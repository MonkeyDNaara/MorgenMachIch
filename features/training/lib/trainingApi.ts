import { z } from "zod";
import {
  ExerciseSchema,
  TrainingSchema,
  WorkoutSchema,
  type Exercise,
  type NewTraining,
  type Training,
  type Workout,
} from "@/lib/types/training";
import type { SessionPatch } from "@/features/training/lib/sessionModel";

/**
 * The training pages talk to `/api/v1` directly (#510): server-first, nothing is
 * kept in IndexedDB or localStorage (decision 13 of #506). Every function takes `fetchImpl`
 * so tests run without a network.
 */

export type TrainingApiError = {
  code: string;
  message: string;
  /** The first field a `422` names, e.g. `name` when a training's name is taken (#572). */
  issue?: { path: string; message: string };
};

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

const IssuesSchema = z.object({
  issues: z.array(z.object({ path: z.string(), message: z.string() })).min(1),
});

function errorOf(json: unknown): TrainingApiError | null {
  if (typeof json !== "object" || json === null || !("error" in json)) return null;
  const { error } = json;
  if (typeof error !== "object" || error === null) return null;
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error ? error.message : undefined;
  if (typeof code !== "string" || typeof message !== "string") return null;
  const details = IssuesSchema.safeParse("details" in error ? error.details : undefined);
  return details.success ? { code, message, issue: details.data.issues[0] } : { code, message };
}

type SendInit = { method?: string; body?: unknown };

/** Sends the request; a refused one throws with the API's error. */
async function send(
  fetchImpl: typeof fetch,
  path: string,
  init: SendInit = {},
): Promise<{ status: number; json: unknown }> {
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
  return { status: response.status, json };
}

async function request<T>(
  fetchImpl: typeof fetch,
  schema: z.ZodType<T>,
  path: string,
  init?: SendInit,
): Promise<T> {
  const { status, json } = await send(fetchImpl, path, init);
  // The answer is checked like any input, so a contract drift shows up as an error, not as
  // a broken page.
  const parsed = z.object({ data: schema }).safeParse(json);
  if (!parsed.success) throw new TrainingRequestError(status, UNKNOWN_ERROR);
  return parsed.data.data;
}

/** All workouts, newest day first. */
export function listWorkouts(fetchImpl: typeof fetch = fetch): Promise<Workout[]> {
  return request(fetchImpl, z.array(WorkoutSchema), "/api/v1/workouts");
}

/** The finished workouts, also those of deleted trainings, newest day first (#574). */
export function listFinishedWorkouts(fetchImpl: typeof fetch = fetch): Promise<Workout[]> {
  return request(fetchImpl, z.array(WorkoutSchema), "/api/v1/workouts?status=completed");
}

const TRAININGS = "/api/v1/trainings";
const trainingPath = (id: string) => `${TRAININGS}/${encodeURIComponent(id)}`;

/** The owner's trainings with their open session, oldest first (#572). */
export function listTrainings(fetchImpl: typeof fetch = fetch): Promise<Training[]> {
  return request(fetchImpl, z.array(TrainingSchema), TRAININGS);
}

/** Creates a training, or replaces all fields of the one with `id`. */
export function saveTraining(
  id: string | null,
  training: NewTraining,
  fetchImpl: typeof fetch = fetch,
): Promise<Training> {
  return id === null
    ? request(fetchImpl, TrainingSchema, TRAININGS, { method: "POST", body: training })
    : request(fetchImpl, TrainingSchema, trainingPath(id), { method: "PATCH", body: training });
}

/** Deletes a training and its open session; completed sessions stay. */
export async function deleteTraining(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await send(fetchImpl, trainingPath(id), { method: "DELETE" });
}

/** "Start": a new session on the local day `date`, or the open one. */
export function startTraining(
  id: string,
  date: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Workout> {
  return request(fetchImpl, WorkoutSchema, `${trainingPath(id)}/start`, {
    method: "POST",
    body: { date },
  });
}

/** The training's last 10 completed sessions, newest first. */
export function listTrainingWorkouts(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Workout[]> {
  return request(fetchImpl, z.array(WorkoutSchema), `${trainingPath(id)}/workouts`);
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

/**
 * "Discard" (#573): deletes the open session. The server refuses one that was finished meanwhile,
 * e.g. on the phone (409). One that is already gone counts as discarded.
 */
export async function discardWorkout(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  try {
    await send(fetchImpl, `${workoutPath(id)}?status=draft`, { method: "DELETE" });
  } catch (error) {
    if (!(error instanceof TrainingRequestError && error.status === 404)) throw error;
  }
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
