import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, Workout } from "@/lib/types/training";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";

/**
 * The real workout routes (#509) against PGlite, with a fake session and a fake owner id —
 * like the exercise route test. One file for all route modules, so they share one database.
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

const list = await import("@/app/api/v1/workouts/route");
const one = await import("@/app/api/v1/workouts/[id]/route");
const complete = await import("@/app/api/v1/workouts/[id]/complete/route");
const template = await import("@/app/api/v1/workouts/[id]/template/route");
const reopen = await import("@/app/api/v1/workouts/[id]/reopen/route");
const progression = await import("@/app/api/v1/exercises/[id]/progression/route");
const unknown = await import("@/app/api/v1/[...path]/route");

const BASE = "http://localhost/api/v1/workouts";
const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

let close: () => Promise<void>;
let squat: Exercise;
let row: Exercise;

/** Only `Date` is faked, so PGlite's own timers keep running. */
const at = (iso: string) => vi.setSystemTime(new Date(iso));

function send(method: string, url: string, body?: unknown, headers: HeadersInit = {}) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** A circuit 40/20 × 2 with both exercises in every round. */
function circuitBody(overrides: Record<string, unknown> = {}) {
  return {
    date: "2026-12-10",
    format: "circuit",
    title: "Circuit 40/20",
    workS: 40,
    restS: 20,
    rounds: 2,
    sets: [1, 2].flatMap((round) => [
      { exerciseId: squat.id, round, position: 0, reps: 12, weightKg: 14 },
      { exerciseId: row.id, round, position: 1, reps: 10, weightKg: 12 },
    ]),
    ...overrides,
  };
}

async function createWorkout(body: unknown = circuitBody()) {
  const response = await list.POST(send("POST", BASE, body), noParams);
  expect(response.status).toBe(201);
  return (await response.json()).data as Workout;
}

async function completeWorkout(id: string) {
  const response = await complete.POST(send("POST", `${BASE}/${id}/complete`), withId(id));
  expect(response.status).toBe(200);
  return (await response.json()).data as Workout;
}

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  close = test.close;
});
afterAll(() => close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-10T08:00:00Z");
  state.userId = await createTestUser(state.db as Database);
  state.ownerId = state.userId;
  const api = services({ db: state.db as Database, userId: state.userId, source: "ui" });
  // The feeds need a settings row (#412); a real user gets it right after sign-in.
  await api.updateSettings({ timeZone: "Europe/Berlin" });
  [squat, row] = (await api.ensureExercises(["Goblet squat", "One-arm row"])).exercises;
});
afterEach(() => vi.useRealTimers());

/** Every route once, for the access tests. */
function everyRoute(id: string) {
  return [
    list.GET(new Request(BASE), noParams),
    list.POST(send("POST", BASE, circuitBody()), noParams),
    one.GET(new Request(`${BASE}/${id}`), withId(id)),
    one.PATCH(send("PATCH", `${BASE}/${id}`, { notes: "x" }), withId(id)),
    one.DELETE(send("DELETE", `${BASE}/${id}`), withId(id)),
    complete.POST(send("POST", `${BASE}/${id}/complete`), withId(id)),
    template.GET(new Request(`${BASE}/${id}/template`), withId(id)),
    reopen.POST(send("POST", `${BASE}/${id}/reopen`), withId(id)),
    progression.GET(
      new Request(`http://localhost/api/v1/exercises/${squat.id}/progression`),
      withId(squat.id),
    ),
  ];
}

describe("owner gate (#509)", () => {
  it("answers another signed-in user on every route exactly like an unknown path", async () => {
    const mine = await createWorkout();
    const expected = await (await unknown.GET()).json();
    state.userId = await createTestUser(state.db as Database, "Stranger");
    for (const response of await Promise.all(everyRoute(mine.id))) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(expected);
    }
  });

  it("checks the owner before the query and the body", async () => {
    state.userId = await createTestUser(state.db as Database, "Stranger");
    const badQuery = await list.GET(new Request(`${BASE}?status=done`), noParams);
    const badBody = await list.POST(send("POST", BASE, { date: "x" }), noParams);
    expect([badQuery.status, badBody.status]).toEqual([404, 404]);
  });

  it("answers 401 on every route without a session", async () => {
    const id = crypto.randomUUID();
    state.userId = null;
    for (const response of await Promise.all(everyRoute(id))) {
      expect(response.status).toBe(401);
    }
  });

  it("refuses a body-less complete without a JSON content type with 415", async () => {
    const created = await createWorkout();
    const response = await complete.POST(
      new Request(`${BASE}/${created.id}/complete`, { method: "POST" }),
      withId(created.id),
    );
    expect(response.status).toBe(415);
  });

  it("refuses a cross-site write with a session cookie with 403", async () => {
    const response = await list.POST(
      send("POST", BASE, circuitBody(), {
        cookie: "s=1",
        host: "localhost",
        origin: "https://evil.example",
      }),
      noParams,
    );
    expect(response.status).toBe(403);
  });
});

describe("workouts for the owner (#509)", () => {
  it("creates a draft (201 + Location) with defaults, reads it back and lists it", async () => {
    const response = await list.POST(
      send("POST", BASE, {
        date: "2026-12-10",
        format: "emom",
        sets: [{ exerciseId: squat.id, round: 1, position: 0 }],
      }),
      noParams,
    );
    expect(response.status).toBe(201);
    const { data: created } = await response.json();
    expect(response.headers.get("Location")).toBe(`/api/v1/workouts/${created.id}`);
    expect(created).toMatchObject({
      status: "draft",
      isWarmup: false,
      completedAt: null,
      title: null,
      workS: null,
      sets: [{ reps: null, weightKg: null, durationS: null, distanceM: null }],
    });
    const read = await one.GET(new Request(`${BASE}/${created.id}`), withId(created.id));
    expect((await read.json()).data).toEqual(created);
    expect((await (await list.GET(new Request(BASE), noParams)).json()).data).toEqual([created]);
  });

  it("refuses server fields, a bad format, a foreign exercise and doubled slots with 422", async () => {
    const [foreign] = (
      await services({
        db: state.db as Database,
        userId: await createTestUser(state.db as Database, "Other"),
        source: "ui",
      }).ensureExercises(["Swing"])
    ).exercises;
    const cases: [unknown, string][] = [
      [circuitBody({ status: "completed" }), ""],
      // Set on the training only (#615).
      [circuitBody({ isWarmup: true }), ""],
      [circuitBody({ format: "tabata" }), "format"],
      // #532: above the bounds is a 422, never a 500 from the integer column.
      [circuitBody({ rounds: 101 }), "rounds"],
      [
        circuitBody({
          sets: [{ exerciseId: squat.id, round: 1, position: 0, reps: 3_000_000_000 }],
        }),
        "sets.0.reps",
      ],
      [circuitBody({ sets: [{ exerciseId: foreign.id, round: 1, position: 0 }] }), "sets"],
      [
        circuitBody({
          sets: [
            { exerciseId: squat.id, round: 1, position: 0 },
            { exerciseId: row.id, round: 1, position: 0 },
          ],
        }),
        "sets",
      ],
    ];
    for (const [body, path] of cases) {
      const response = await list.POST(send("POST", BASE, body), noParams);
      expect(response.status, path).toBe(422);
      expect((await response.json()).error.details.issues[0].path, path).toBe(path);
    }
    expect((await (await list.GET(new Request(BASE), noParams)).json()).data).toEqual([]);
  });

  it("PATCH replaces all sets and keeps the rest; an empty patch is a 422", async () => {
    const created = await createWorkout();
    const response = await one.PATCH(
      send("PATCH", `${BASE}/${created.id}`, {
        sets: [{ exerciseId: squat.id, round: 1, position: 0, reps: 15 }],
      }),
      withId(created.id),
    );
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.sets).toEqual([
      {
        exerciseId: squat.id,
        round: 1,
        position: 0,
        reps: 15,
        weightKg: null,
        durationS: null,
        distanceM: null,
      },
    ]);
    expect(data.title).toBe("Circuit 40/20");
    const empty = await one.PATCH(send("PATCH", `${BASE}/${created.id}`, {}), withId(created.id));
    expect(empty.status).toBe(422);
  });

  it("PATCH refuses the warm-up mark, which only the training sets (#615)", async () => {
    const created = await createWorkout();
    const response = await one.PATCH(
      send("PATCH", `${BASE}/${created.id}`, { notes: "x", isWarmup: true }),
      withId(created.id),
    );
    expect(response.status).toBe(422);
    const read = await one.GET(new Request(`${BASE}/${created.id}`), withId(created.id));
    expect((await read.json()).data).toEqual(created);
  });

  it("complete is idempotent and the status filter separates drafts", async () => {
    const created = await createWorkout();
    const draft = await createWorkout(circuitBody({ date: "2026-12-11" }));
    at("2026-12-10T08:30:00Z");
    const first = await completeWorkout(created.id);
    expect(first).toMatchObject({ status: "completed", completedAt: "2026-12-10T08:30:00.000Z" });
    at("2026-12-10T09:00:00Z");
    expect(await completeWorkout(created.id)).toEqual(first);

    const completed = await list.GET(new Request(`${BASE}?status=completed`), noParams);
    expect((await completed.json()).data.map((w: Workout) => w.id)).toEqual([created.id]);
    const drafts = await list.GET(new Request(`${BASE}?status=draft`), noParams);
    expect((await drafts.json()).data.map((w: Workout) => w.id)).toEqual([draft.id]);
  });

  it("complete takes an optional date (#559)", async () => {
    const created = await createWorkout();
    const response = await complete.POST(
      send("POST", `${BASE}/${created.id}/complete`, { date: "2026-12-15" }),
      withId(created.id),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ status: "completed", date: "2026-12-15" });
  });

  it("complete without a body, or with an empty object, keeps the date (#559)", async () => {
    const [first, second] = [await createWorkout(), await createWorkout()];
    expect((await completeWorkout(first.id)).date).toBe("2026-12-10");
    const response = await complete.POST(
      send("POST", `${BASE}/${second.id}/complete`, {}),
      withId(second.id),
    );
    expect((await response.json()).data).toMatchObject({ status: "completed", date: "2026-12-10" });
  });

  it("complete refuses an invalid body and the workout stays a draft (#559)", async () => {
    const created = await createWorkout();
    const post = (body: unknown) =>
      complete.POST(send("POST", `${BASE}/${created.id}/complete`, body), withId(created.id));
    for (const body of [{ date: "2026-02-30" }, { date: null }, { day: "2026-12-15" }, null]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(422);
    }
    const broken = await complete.POST(
      new Request(`${BASE}/${created.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      }),
      withId(created.id),
    );
    expect(broken.status).toBe(400);
    const stored = await one.GET(new Request(`${BASE}/${created.id}`), withId(created.id));
    expect((await stored.json()).data).toEqual(created);
  });

  it("reopen (the Undo of complete) makes it a draft again (#433)", async () => {
    const created = await createWorkout();
    await completeWorkout(created.id);
    const response = await reopen.POST(
      send("POST", `${BASE}/${created.id}/reopen`),
      withId(created.id),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ status: "draft", completedAt: null });
  });

  it("deletes softly: 204, then 404, and the feed reports it", async () => {
    const created = await createWorkout();
    at("2026-12-10T09:00:00Z");
    const response = await one.DELETE(send("DELETE", `${BASE}/${created.id}`), withId(created.id));
    expect(response.status).toBe(204);
    expect((await one.GET(new Request(`${BASE}/${created.id}`), withId(created.id))).status).toBe(
      404,
    );
    const feed = await list.GET(new Request(`${BASE}?updatedSince=2026-12-10T08:30:00Z`), noParams);
    expect((await feed.json()).data.deleted).toEqual([
      { id: created.id, deletedAt: "2026-12-10T09:00:00.000Z" },
    ]);
  });

  it("status=draft (Discard) keeps a completed workout: 409 (#573)", async () => {
    const created = await createWorkout();
    await completeWorkout(created.id);
    const discard = (query: string) =>
      one.DELETE(send("DELETE", `${BASE}/${created.id}${query}`), withId(created.id));
    const refused = await discard("?status=draft");
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.code).toBe("conflict");
    expect((await discard("?status=completed")).status).toBe(422);
    await reopen.POST(send("POST", `${BASE}/${created.id}/reopen`), withId(created.id));
    expect((await discard("?status=draft")).status).toBe(204);
  });

  it("template is an unsaved draft with the same exercises, weights and timer", async () => {
    const created = await createWorkout();
    await completeWorkout(created.id);
    const response = await template.GET(
      new Request(`${BASE}/${created.id}/template`),
      withId(created.id),
    );
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toMatchObject({ format: "circuit", workS: 40, restS: 20, rounds: 2 });
    expect(data.sourceWorkoutId).toBe(created.id);
    expect(data.sets[0]).toMatchObject({
      exerciseId: squat.id,
      weightKg: 14,
      reps: null,
      lastReps: 12,
    });
    expect((await (await list.GET(new Request(BASE), noParams)).json()).data).toHaveLength(1);
  });

  it("an unknown or malformed id is 404 on every id route", async () => {
    for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
      expect((await one.GET(new Request(`${BASE}/${id}`), withId(id))).status).toBe(404);
      expect(
        (await one.PATCH(send("PATCH", `${BASE}/${id}`, { notes: "x" }), withId(id))).status,
      ).toBe(404);
      expect((await complete.POST(send("POST", `${BASE}/${id}/complete`), withId(id))).status).toBe(
        404,
      );
      expect((await template.GET(new Request(`${BASE}/${id}/template`), withId(id))).status).toBe(
        404,
      );
    }
  });
});

describe("check-in feed (#509 spec delta)", () => {
  it("returns every workout completed or corrected since the cursor, and a new cursor", async () => {
    const created = await createWorkout();
    at("2026-12-10T08:30:00Z");
    await completeWorkout(created.id);
    await createWorkout(circuitBody({ date: "2026-12-11" })); // draft, left out

    at("2026-12-10T20:00:00Z");
    const first = await list.GET(
      new Request(`${BASE}?status=completed&updatedSince=2026-12-09T20:00:00Z`),
      noParams,
    );
    const firstBody = await first.json();
    expect(firstBody.data.items.map((w: Workout) => w.id)).toEqual([created.id]);
    const cursor: string = firstBody.meta.cursor;

    at("2026-12-11T07:00:00Z");
    await one.PATCH(
      send("PATCH", `${BASE}/${created.id}`, { notes: "Last round heavy" }),
      withId(created.id),
    );
    at("2026-12-11T20:00:00Z");
    const next = await list.GET(
      new Request(`${BASE}?status=completed&updatedSince=${encodeURIComponent(cursor)}`),
      noParams,
    );
    const nextBody = await next.json();
    expect(nextBody.data.items).toHaveLength(1);
    expect(nextBody.data.items[0]).toMatchObject({
      status: "completed",
      notes: "Last round heavy",
    });
    expect(nextBody.meta.cursor > cursor).toBe(true);
  });

  it("refuses a cursor without an offset, an unknown status and an unknown parameter", async () => {
    const cases: [string, string][] = [
      ["?updatedSince=2026-12-09T20:00:00", "updatedSince"],
      ["?updatedSince=yesterday", "updatedSince"],
      ["?status=done", "status"],
      ["?since=2026-12-09T20:00:00Z", "since"],
    ];
    for (const [query, path] of cases) {
      const response = await list.GET(new Request(`${BASE}${query}`), noParams);
      expect(response.status, query).toBe(422);
      expect((await response.json()).error.details.issues[0].path, query).toBe(path);
    }
  });
});

describe("progression (#509)", () => {
  const url = (id: string, query = "") =>
    new Request(`http://localhost/api/v1/exercises/${id}/progression${query}`);

  it("returns the top set per completed workout, oldest first, at most `limit`", async () => {
    for (const [date, weightKg] of [
      ["2026-12-01", 12],
      ["2026-12-03", 14],
      ["2026-12-05", 16],
    ] as const) {
      const workout = await createWorkout(
        circuitBody({
          date,
          sets: [{ exerciseId: squat.id, round: 1, position: 0, reps: 10, weightKg }],
        }),
      );
      await completeWorkout(workout.id);
    }
    const response = await progression.GET(url(squat.id, "?limit=2"), withId(squat.id));
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.map((p: { date: string; weightKg: number }) => [p.date, p.weightKg])).toEqual([
      ["2026-12-03", 14],
      ["2026-12-05", 16],
    ]);
  });

  it("refuses a bad limit with the path limit, and an unknown exercise with 404", async () => {
    for (const limit of ["0", "51", "abc", "2.5", ""]) {
      const response = await progression.GET(url(squat.id, `?limit=${limit}`), withId(squat.id));
      expect(response.status, limit).toBe(422);
      expect((await response.json()).error.details.issues[0].path, limit).toBe("limit");
    }
    const id = crypto.randomUUID();
    expect((await progression.GET(url(id), withId(id))).status).toBe(404);
  });
});
