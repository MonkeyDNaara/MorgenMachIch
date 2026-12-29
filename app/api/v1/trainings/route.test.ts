import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, Training, Workout } from "@/lib/types/training";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newWorkout } from "@/server/test/fixtures";

/**
 * The real training routes (#571) against PGlite, with a fake session and a fake owner id —
 * like the workout route test. One file for all route modules, so they share one database.
 */
const state = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  ownerId: null as string | null,
}));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  const { services } = await import("@/server/services");
  const { errorResponse } = await import("@/server/auth/requireUser");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.userId
          ? { ok: true, userId: state.userId, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const list = await import("@/app/api/v1/trainings/route");
const one = await import("@/app/api/v1/trainings/[id]/route");
const start = await import("@/app/api/v1/trainings/[id]/start/route");
const sessions = await import("@/app/api/v1/trainings/[id]/workouts/route");
const unknown = await import("@/app/api/v1/[...path]/route");

const BASE = "http://localhost/api/v1/trainings";
const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

let close: () => Promise<void>;
let squat: Exercise;

function send(method: string, url: string, body?: unknown, headers: HeadersInit = {}) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const trainingBody = (overrides: Record<string, unknown> = {}) => ({
  name: "Full body",
  format: "circuit",
  workS: 40,
  restS: 20,
  rounds: 2,
  exercises: [{ exerciseId: squat.id, reps: 12, weightKg: 14 }],
  ...overrides,
});

const post = (body: unknown) => list.POST(send("POST", BASE, body), noParams);
const patch = (id: string, body: unknown) =>
  one.PATCH(send("PATCH", `${BASE}/${id}`, body), withId(id));
const remove = (id: string) => one.DELETE(send("DELETE", `${BASE}/${id}`), withId(id));
const startOn = (id: string, body: unknown = { date: "2026-12-23" }) =>
  start.POST(send("POST", `${BASE}/${id}/start`, body), withId(id));
const sessionsOf = (id: string, query = "") =>
  sessions.GET(new Request(`${BASE}/${id}/workouts${query}`), withId(id));

const api = () =>
  services({ db: state.db as Database, userId: state.userId as string, source: "ui" });

async function create(body: unknown = trainingBody()): Promise<Training> {
  const response = await post(body);
  expect(response.status).toBe(201);
  return (await response.json()).data;
}

async function listed(): Promise<Training[]> {
  const response = await list.GET(new Request(BASE), noParams);
  expect(response.status).toBe(200);
  return (await response.json()).data;
}

const firstPath = async (response: Response) =>
  (await response.json()).error.details.issues[0].path as string;

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  close = test.close;
});
afterAll(() => close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T08:00:00Z"));
  state.userId = await createTestUser(state.db as Database);
  state.ownerId = state.userId;
  [squat] = (await api().ensureExercises(["Goblet squat"])).exercises;
});
afterEach(() => vi.useRealTimers());

/** Every route once, for the access tests. */
const everyRoute = (id: string) => [
  list.GET(new Request(BASE), noParams),
  post(trainingBody({ name: "Other" })),
  patch(id, { rounds: 5 }),
  remove(id),
  startOn(id),
  sessionsOf(id),
];

describe("access (#571)", () => {
  it("answers another signed-in user like an unknown path and changes nothing", async () => {
    const mine = await create();
    const expected = await (await unknown.GET()).json();
    state.userId = await createTestUser(state.db as Database, "Stranger");
    for (const response of await Promise.all(everyRoute(mine.id))) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(expected);
    }
    expect(await api().getTrainings()).toEqual([]);
    state.userId = state.ownerId;
    expect(await listed()).toEqual([mine]);
    expect(await api().getWorkouts()).toEqual([]);
  });

  it("checks the owner before the query and the body", async () => {
    state.userId = await createTestUser(state.db as Database, "Stranger");
    const badQuery = await list.GET(new Request(`${BASE}?x=1`), noParams);
    expect([badQuery.status, (await post({ name: "" })).status]).toEqual([404, 404]);
  });

  it("answers 401 on every route without a session", async () => {
    const id = crypto.randomUUID();
    state.userId = null;
    for (const response of await Promise.all(everyRoute(id))) expect(response.status).toBe(401);
  });

  it("refuses a cross-site write with a session cookie with 403", async () => {
    const response = await list.POST(
      send("POST", BASE, trainingBody(), {
        cookie: "s=1",
        host: "localhost",
        origin: "https://evil.example",
      }),
      noParams,
    );
    expect(response.status).toBe(403);
    expect(await listed()).toEqual([]);
  });
});

describe("create, list, change, delete (#571)", () => {
  it("creates with defaults (201 + Location) and lists it", async () => {
    const response = await post({
      name: " Legs ",
      format: "sets",
      exercises: [{ exerciseId: squat.id }],
    });
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(response.headers.get("Location")).toBe(`/api/v1/trainings/${data.id}`);
    expect(data).toMatchObject({
      name: "Legs",
      workS: null,
      restS: null,
      rounds: null,
      isWarmup: false,
      openWorkoutId: null,
      exercises: [{ exerciseId: squat.id, reps: null, weightKg: null }],
    });
    expect(await listed()).toEqual([data]);
  });

  it("refuses invalid values with 422 and the path, and saves nothing", async () => {
    const stranger = services({
      db: state.db as Database,
      userId: await createTestUser(state.db as Database, "Other"),
      source: "ui",
    });
    const [foreign] = (await stranger.ensureExercises(["Swing"])).exercises;
    const exercise = (values: object) => ({ exercises: [{ exerciseId: squat.id, ...values }] });
    const cases: [Record<string, unknown>, string][] = [
      [{ name: " " }, "name"],
      [{ format: "tabata" }, "format"],
      [{ rounds: 101 }, "rounds"],
      [{ workS: 0 }, "workS"],
      [{ restS: 3601 }, "restS"],
      [{ isWarmup: "yes" }, "isWarmup"],
      [{ isWarmup: null }, "isWarmup"],
      [exercise({ reps: 3_000_000_000 }), "exercises.0.reps"],
      [exercise({ weightKg: 1000 }), "exercises.0.weightKg"],
      [exercise({ round: 1 }), "exercises.0"],
      [{ exercises: [{ exerciseId: foreign.id }] }, "exercises"],
      [{ rounds: 100, exercises: Array(6).fill({ exerciseId: squat.id }) }, "exercises"],
      [{ openWorkoutId: crypto.randomUUID() }, ""],
    ];
    for (const [overrides, path] of cases) {
      const response = await post(trainingBody(overrides));
      expect(response.status, JSON.stringify(overrides)).toBe(422);
      expect(await firstPath(response)).toBe(path);
    }
    expect(await listed()).toEqual([]);
  });

  it("refuses a NUL character and days outside 2000 to 2100 with 422 (#597)", async () => {
    expect((await post(trainingBody({ name: `a${String.fromCharCode(0)}` }))).status).toBe(422);
    expect(await api().getTrainings()).toEqual([]);
    const { id } = await api().createTraining(trainingBody() as never);
    for (const date of ["0000-01-01", "1999-12-31", "2101-01-01"]) {
      const response = await startOn(id, { date });
      expect(response.status, date).toBe(422);
      expect((await response.json()).error.details.issues[0].path).toBe("date");
    }
    expect(await api().getWorkouts()).toEqual([]);
  });

  it("refuses a taken name on create and rename", async () => {
    await create();
    const legs = await create(trainingBody({ name: "Legs" }));
    for (const response of [
      await post(trainingBody({ name: "FULL body" })),
      await patch(legs.id, { name: "full body " }),
    ]) {
      expect(response.status).toBe(422);
      expect(await firstPath(response)).toBe("name");
    }
  });

  it("PATCH changes only the sent fields; an empty or invalid patch is a 422", async () => {
    const created = await create();
    const response = await patch(created.id, { rounds: 4, workS: null });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toEqual({ ...created, rounds: 4, workS: null });
    expect((await patch(created.id, {})).status).toBe(422);
    expect((await patch(created.id, { rounds: 0 })).status).toBe(422);
    expect(await listed()).toEqual([data]);
  });

  it("creates a warm-up when the mark is sent (#615)", async () => {
    const created = await create(trainingBody({ isWarmup: true }));
    expect(created.isWarmup).toBe(true);
    expect(await listed()).toEqual([created]);
  });

  it("a PATCH sets the warm-up mark for its sessions; one without it keeps the mark (#615)", async () => {
    const created = await create();
    const { data: session } = await (await startOn(created.id)).json();
    expect([created.isWarmup, session.isWarmup]).toEqual([false, false]);
    expect((await patch(created.id, { isWarmup: "yes" })).status).toBe(422);
    expect(await listed()).toEqual([{ ...created, openWorkoutId: session.id }]);
    expect((await (await patch(created.id, { isWarmup: true })).json()).data.isWarmup).toBe(true);
    // The default of a new training must not reach a patch, or this one would remove the mark.
    expect((await (await patch(created.id, { rounds: 4 })).json()).data.isWarmup).toBe(true);
    expect(await api().getWorkouts()).toMatchObject([{ id: session.id, isWarmup: true }]);
  });

  it("deletes with 204, discards the open session, and is 404 afterwards", async () => {
    const created = await create();
    await startOn(created.id);
    expect((await remove(created.id)).status).toBe(204);
    expect(await listed()).toEqual([]);
    expect(await api().getWorkouts()).toEqual([]);
    expect((await remove(created.id)).status).toBe(404);
  });

  it("an unknown or malformed id is 404 on every id route", async () => {
    for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
      for (const response of await Promise.all(everyRoute(id).slice(2))) {
        expect(response.status, id).toBe(404);
      }
    }
  });
});

describe("start (#571)", () => {
  it("creates a session: 201 with the workout's Location, listed as open", async () => {
    const training = await create();
    const response = await startOn(training.id);
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(response.headers.get("Location")).toBe(`/api/v1/workouts/${data.id}`);
    expect(data).toMatchObject({ status: "draft", date: "2026-12-23", title: "Full body" });
    expect(data.sets).toHaveLength(2);
    expect((await listed())[0].openWorkoutId).toBe(data.id);
  });

  it("started twice: 200 with the open session, no second one", async () => {
    const training = await create();
    const first = (await (await startOn(training.id)).json()).data;
    const response = await startOn(training.id, { date: "2026-12-24" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    expect((await response.json()).data).toEqual(first);
    expect(await api().getWorkouts()).toHaveLength(1);
  });

  it("refuses a missing or invalid day and an extra field with 422", async () => {
    const training = await create();
    for (const [body, path] of [
      [{}, "date"],
      [{ date: "2026-02-30" }, "date"],
      [{ date: "2026-12-23", weightKg: 5 }, ""],
    ] as const) {
      const response = await startOn(training.id, body);
      expect(response.status, JSON.stringify(body)).toBe(422);
      expect(await firstPath(response)).toBe(path);
    }
    expect(await api().getWorkouts()).toEqual([]);
  });
});

describe("sessions of a training (#571)", () => {
  it("returns the completed ones, newest first, 10 by default and at most `limit`", async () => {
    for (let day = 1; day <= 12; day++) {
      const date = `2026-12-${String(day).padStart(2, "0")}`;
      const { id } = await api().createWorkout(newWorkout({ title: "Full body", date }));
      await api().completeWorkout(id);
    }
    const training = await create();
    await startOn(training.id);
    const days = async (query: string) =>
      (await (await sessionsOf(training.id, query)).json()).data.map((w: Workout) => w.date);
    expect(await days("")).toHaveLength(10);
    expect(await days("?limit=2")).toEqual(["2026-12-12", "2026-12-11"]);
  });

  it("refuses a bad limit and an unknown parameter with the path", async () => {
    const training = await create();
    for (const limit of ["0", "51", "abc", "2.5", ""]) {
      const response = await sessionsOf(training.id, `?limit=${limit}`);
      expect(response.status, limit).toBe(422);
      expect(await firstPath(response)).toBe("limit");
    }
    expect(await firstPath(await sessionsOf(training.id, "?page=2"))).toBe("page");
  });
});
