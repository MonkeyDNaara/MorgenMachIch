import { z } from "zod";
import {
  ExerciseSchema,
  WorkoutSchema,
  WorkoutTemplateSchema,
  type Exercise,
  type Workout,
  type WorkoutTemplate,
} from "@/lib/types/training";
import type { SessionPatch } from "@/features/training/lib/sessionModel";

/**
 * The training page talks to `/api/v1/workouts` directly (#510): server-first, nothing is
 * kept in IndexedDB or localStorage (decision 13 of #506). Every function takes `fetchImpl`
 * so tests run without a network.
 */

export type TrainingApiError = { code: string; message: string };

const NETWORK_ERROR: TrainingApiError = {
  code: "network",
  message: "No connection. Check the network and try again.",
};
const UNKNOWN_ERROR: TrainingApiError = {
  code: "unknown",
  message: "The request failed. Try again shortly.",
};

/** Thrown by every call; `code` and `message` come from the API's error contract when present. */
export class TrainingRequestError extends Error {
  constructor(
    readonly status: number,
    readonly error: TrainingApiError,
  ) {
    super(error.message);
    this.name = "TrainingRequestError";
  }
}

function errorOf(json: unknown): TrainingApiError | null {
  if (typeof json !== "object" || json === null || !("error" in json)) return null;
  const { error } = json;
  if (typeof error !== "object" || error === null) return null;
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error ? error.message : undefined;
  return typeof code === "string" && typeof message === "string" ? { code, message } : null;
}

async function request<T>(
  fetchImpl: typeof fetch,
  schema: z.ZodType<T>,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(path, {
      method: init.method ?? "GET",
      // Every POST needs the JSON content type, also without a body (#509).
      headers: init.method ? { "Content-Type": "application/json" } : undefined,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new TrainingRequestError(0, NETWORK_ERROR);
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new TrainingRequestError(response.status, errorOf(json) ?? UNKNOWN_ERROR);
  // The answer is checked like any input, so a contract drift shows up as an error, not as
  // a broken page.
  const parsed = z.object({ data: schema }).safeParse(json);
  if (!parsed.success) throw new TrainingRequestError(response.status, UNKNOWN_ERROR);
  return parsed.data.data;
}

/** All workouts, newest day first. */
export function listWorkouts(fetchImpl: typeof fetch = fetch): Promise<Workout[]> {
  return request(fetchImpl, z.array(WorkoutSchema), "/api/v1/workouts");
}

/** "+ New training": an empty circuit draft for `date`, the plan's default (40/20 × 3). */
export function startNewWorkout(date: string, fetchImpl: typeof fetch = fetch): Promise<Workout> {
  return request(fetchImpl, WorkoutSchema, "/api/v1/workouts", {
    method: "POST",
    body: { date, format: "circuit", workS: 40, restS: 20, rounds: 3 },
  });
}

/**
 * "Repeat last": a new draft for `date` from the template of `sourceId` — same exercises,
 * weights and timer settings, reps empty.
 */
export async function repeatWorkout(
  sourceId: string,
  date: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Workout> {
  const template = await request(
    fetchImpl,
    WorkoutTemplateSchema,
    `/api/v1/workouts/${encodeURIComponent(sourceId)}/template`,
  );
  return request(fetchImpl, WorkoutSchema, "/api/v1/workouts", {
    method: "POST",
    body: draftFromTemplate(template, date),
  });
}

/** The create body for a template: `lastReps` is only a hint and is not sent. */
export function draftFromTemplate(template: WorkoutTemplate, date: string) {
  const { title, format, workS, restS, rounds } = template;
  return {
    date,
    format,
    title,
    workS,
    restS,
    rounds,
    sets: template.sets.map((set) => ({
      exerciseId: set.exerciseId,
      round: set.round,
      position: set.position,
      reps: set.reps,
      weightKg: set.weightKg,
      durationS: set.durationS,
      distanceM: set.distanceM,
    })),
  };
}

const workoutPath = (id: string) => `/api/v1/workouts/${encodeURIComponent(id)}`;

/** One workout with its sets (404 → `TrainingRequestError` with status 404). */
export function getWorkout(id: string, fetchImpl: typeof fetch = fetch): Promise<Workout> {
  return request(fetchImpl, WorkoutSchema, workoutPath(id));
}

/** The session's autosave: all edited fields, `sets` replace all sets. */
export function saveWorkout(
  id: string,
  patch: SessionPatch,
  fetchImpl: typeof fetch = fetch,
): Promise<Workout> {
  return request(fetchImpl, WorkoutSchema, workoutPath(id), { method: "PATCH", body: patch });
}

/** "Mark as completed" (idempotent); `date` is the local day the training counts for (#559). */
export function completeWorkout(
  id: string,
  date: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Workout> {
  return request(fetchImpl, WorkoutSchema, `${workoutPath(id)}/complete`, {
    method: "POST",
    body: { date },
  });
}

/** The Undo of "Mark as completed": a draft again. */
export function reopenWorkout(id: string, fetchImpl: typeof fetch = fetch): Promise<Workout> {
  return request(fetchImpl, WorkoutSchema, `${workoutPath(id)}/reopen`, { method: "POST" });
}

/** The owner's exercises, for the picker. */
export function listExercises(fetchImpl: typeof fetch = fetch): Promise<Exercise[]> {
  return request(fetchImpl, z.array(ExerciseSchema), "/api/v1/exercises");
}

/** The picker's "Create “…”": the exercise for `name`, created when it is new. */
export async function ensureExercise(
  name: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Exercise> {
  const { exercises } = await request(
    fetchImpl,
    z.object({ exercises: z.array(ExerciseSchema), created: z.array(ExerciseSchema) }),
    "/api/v1/exercises/ensure",
    { method: "POST", body: { names: [name] } },
  );
  const [exercise] = exercises;
  if (!exercise) throw new TrainingRequestError(200, UNKNOWN_ERROR);
  return exercise;
}
