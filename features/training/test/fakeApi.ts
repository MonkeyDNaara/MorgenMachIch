import { vi } from "vitest";
import type { Exercise, Training, Workout } from "@/lib/types/training";

/** Test data and a fake `/api/v1` for the training pages (#572). */

const AT = "2026-12-20T08:00:00.000Z";
const exercise = (id: string, name: string): Exercise => ({
  id,
  name,
  kind: "strength",
  createdAt: AT,
  updatedAt: AT,
});
export const SQUAT = exercise("squat", "Goblet squat");
export const ROW = exercise("row", "One-arm row");

export function training(overrides: Partial<Training> = {}): Training {
  return {
    id: "t1",
    name: "Legs",
    format: "circuit",
    workS: 40,
    restS: 20,
    rounds: 3,
    exercises: [
      { exerciseId: SQUAT.id, reps: 12, weightKg: 14.5 },
      { exerciseId: ROW.id, reps: 10, weightKg: null },
    ],
    openWorkoutId: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

/** A finished session: squat 12, 11 and nothing in the last round, row 10 in every round. */
export function session(id: string, date: string): Workout {
  return {
    id,
    date,
    title: "Legs",
    format: "circuit",
    status: "completed",
    workS: 40,
    restS: 20,
    rounds: 3,
    durationMin: 29,
    notes: null,
    completedAt: AT,
    createdAt: AT,
    updatedAt: AT,
    sets: [12, 11, null].flatMap((reps, i) =>
      [SQUAT, ROW].map(({ id: exerciseId }, position) => ({
        exerciseId,
        round: i + 1,
        position,
        reps: position === 0 ? reps : 10,
        weightKg: position === 0 ? 14.5 : null,
        durationS: null,
        distanceM: null,
      })),
    ),
  };
}

/** The open session `w9`: started, not finished. */
export const openSession: Workout = {
  ...session("w9", "2026-12-23"),
  status: "draft",
  completedAt: null,
  durationMin: null,
};

export const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

type Handler = (body: unknown) => Response | Promise<Response>;
type FakeApi = {
  trainings?: Training[];
  exercises?: Exercise[];
  sessions?: Workout[];
} & { [route: `${"GET" | "POST" | "PATCH" | "DELETE"} ${string}`]: Handler };

/** Answers like the API; a `"METHOD /path"` entry replaces one route. */
export function fakeApi({
  trainings = [],
  exercises = [SQUAT, ROW],
  sessions = [],
  ...routes
}: FakeApi) {
  const defaults: Record<string, Handler> = {
    "GET /api/v1/trainings": () => answer(200, { data: trainings }),
    "GET /api/v1/exercises": () => answer(200, { data: exercises }),
    "GET /api/v1/trainings/t1/workouts": () => answer(200, { data: sessions }),
    "POST /api/v1/trainings": (body) => answer(201, { data: training(body as object) }),
    "PATCH /api/v1/trainings/t1": (body) => answer(200, { data: training(body as object) }),
    "DELETE /api/v1/trainings/t1": () => answer(204),
    "POST /api/v1/trainings/t1/start": () =>
      answer(201, {
        data: { ...session("w-new", "2026-12-23"), status: "draft", completedAt: null },
      }),
    "GET /api/v1/workouts/w9": () => answer(200, { data: openSession }),
    "DELETE /api/v1/workouts/w9": () => answer(204),
    "POST /api/v1/exercises/ensure": (body) => {
      const [name] = (body as { names: string[] }).names;
      const created = exercise("new", name);
      return answer(200, { data: { exercises: [created], created: [created] } });
    },
  };
  const handlers: Record<string, Handler | undefined> = { ...defaults, ...routes };
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const handler = handlers[`${init?.method ?? "GET"} ${String(url)}`];
    if (!handler) throw new Error(`Unexpected request: ${init?.method} ${String(url)}`);
    return handler(init?.body ? JSON.parse(String(init.body)) : undefined);
  });
}
