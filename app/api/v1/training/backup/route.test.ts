import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrainingBackupFile } from "@/lib/domain/trainingBackup";
import { exercises, trainingExercises, trainings, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSet, newTask, newTraining, newWorkout } from "@/server/test/fixtures";

/** The real export route (#636) against PGlite, with a fake session, key and owner id. */
const state = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  ownerId: null as string | null,
}));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  const { services } = await import("@/server/services");
  const { errorResponse } = await import("@/server/auth/requireUser");
  const { createRateLimiter } = await import("@/server/auth/rateLimit");
  const { API_KEY_SCOPES } = await import("@/lib/types/apiKeys");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.userId
          ? { ok: true, userId: state.userId, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      keys: {
        authenticate: async () => ({
          keyId: "key-1",
          name: "manager-agent",
          userId: state.userId as string,
          scopes: [...API_KEY_SCOPES],
          source: "claude" as const,
        }),
        limiter: createRateLimiter({ limit: 10_000, windowMs: 60_000 }),
      },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const route = await import("@/app/api/v1/training/backup/route");
const taskBackup = await import("@/app/api/v1/backup/route");
const unknown = await import("@/app/api/v1/[...path]/route");

const URL = "http://localhost/api/v1/training/backup";
const noParams = { params: Promise.resolve({}) };
const get = (query = "", headers: HeadersInit = {}) =>
  route.GET(new Request(`${URL}${query}`, { headers }), noParams);

const db = () => state.db as Database;
const api = () => services({ db: db(), userId: state.userId as string, source: "ui" });
const at = (iso: string) => vi.setSystemTime(new Date(iso));

async function exported(): Promise<TrainingBackupFile> {
  const response = await get();
  expect(response.status).toBe(200);
  return response.json();
}

let close: () => Promise<void>;

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  close = test.close;
});
afterAll(() => close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-23T08:00:00Z");
  state.userId = await createTestUser(db());
  state.ownerId = state.userId;
  await api().updateSettings({ timeZone: "Europe/Berlin" });
});
afterEach(() => vi.useRealTimers());

describe("GET /api/v1/training/backup (#636)", () => {
  it("exports every training, exercise and session with its sets, but no deleted session", async () => {
    const [squat, row] = (await api().ensureExercises(["Goblet squat", "One-arm row"])).exercises;
    const training = await api().createTraining(
      newTraining({
        rounds: 1,
        exercises: [
          { exerciseId: row.id, reps: 10, weightKg: 12.5 },
          { exerciseId: squat.id, reps: 12, weightKg: 14 },
        ],
      }),
    );
    const done = (await api().startTraining(training.id, { date: "2026-12-20" })).workout;
    await api().completeWorkout(done.id);
    const gone = (await api().startTraining(training.id, { date: "2026-12-21" })).workout;
    await api().deleteWorkout(gone.id);
    const open = (await api().startTraining(training.id, { date: "2026-12-22" })).workout;

    const { data, ...envelope } = await exported();
    expect(envelope).toEqual({
      app: "morgenmachich-training",
      version: 1,
      exportedAt: "2026-12-23T08:00:00.000Z",
      skipped: { exercises: 0, trainings: 0, workouts: 0 },
    });
    expect(data.exercises.map((e) => [e.name, e.deletedAt])).toEqual(
      expect.arrayContaining([
        ["Goblet squat", null],
        ["One-arm row", null],
      ]),
    );
    expect(data.trainings).toHaveLength(1);
    expect(data.trainings[0]).toMatchObject({ id: training.id, name: "Full body" });
    expect(data.trainings[0].exercises.map((e) => [e.exerciseId, e.weightKg])).toEqual([
      [row.id, 12.5],
      [squat.id, 14],
    ]);
    expect(
      data.workouts.map((w) => [w.id, w.status, w.trainingId, w.sets.map((s) => s.exerciseId)]),
    ).toEqual([
      [done.id, "completed", training.id, [row.id, squat.id]],
      [open.id, "draft", training.id, [row.id, squat.id]],
    ]);
  });

  it("has the time of the last weight change, which the API answers leave out", async () => {
    const [squat, row] = (await api().ensureExercises(["Goblet squat", "One-arm row"])).exercises;
    const plan = (squatKg: number) => [
      { exerciseId: squat.id, reps: 12, weightKg: squatKg },
      { exerciseId: row.id, reps: 12, weightKg: 10 },
    ];
    const { id } = await api().createTraining(newTraining({ exercises: plan(14) }));
    at("2026-12-24T09:30:00Z");
    await api().updateTraining(id, { exercises: plan(16) });

    const [training] = (await exported()).data.trainings;
    expect(training.exercises.map((e) => e.weightChangedAt)).toEqual([
      "2026-12-24T09:30:00.000Z",
      "2026-12-23T08:00:00.000Z",
    ]);
    // Rows from before #573 have none.
    await db()
      .update(trainingExercises)
      .set({ weightChangedAt: null })
      .where(eq(trainingExercises.trainingId, id));
    expect((await exported()).data.trainings[0].exercises[0].weightChangedAt).toBeNull();
  });

  it("keeps a session whose training was deleted, without a training", async () => {
    const training = await api().createTraining(newTraining());
    const { workout } = await api().startTraining(training.id, { date: "2026-12-20" });
    await api().completeWorkout(workout.id);
    await api().deleteTraining(training.id);

    const { data } = await exported();
    expect(data.trainings).toEqual([]);
    expect(data.workouts.map((w) => [w.id, w.trainingId])).toEqual([[workout.id, null]]);
  });

  it("has every value of a session and its sets", async () => {
    const [squat] = (await api().ensureExercises(["Goblet squat"])).exercises;
    const created = await api().createWorkout(
      newWorkout({
        durationMin: 25,
        notes: "Felt good",
        sets: [
          newSet(squat.id, { round: 1, position: 0, reps: 12, weightKg: 14.25 }),
          newSet(squat.id, { round: 2, position: 1, reps: null, durationS: 40, distanceM: 300 }),
        ],
      }),
    );
    at("2026-12-23T08:30:00Z");
    await api().completeWorkout(created.id);
    expect((await exported()).data.workouts).toEqual([
      {
        id: created.id,
        trainingId: null,
        date: "2026-12-10",
        title: "Circuit 40/20",
        format: "circuit",
        status: "completed",
        isWarmup: false,
        workS: 40,
        restS: 20,
        rounds: 3,
        durationMin: 25,
        notes: "Felt good",
        completedAt: "2026-12-23T08:30:00.000Z",
        createdAt: "2026-12-23T08:00:00.000Z",
        updatedAt: "2026-12-23T08:30:00.000Z",
        sets: [
          {
            exerciseId: squat.id,
            round: 1,
            position: 0,
            reps: 12,
            weightKg: 14.25,
            durationS: null,
            distanceM: null,
          },
          {
            exerciseId: squat.id,
            round: 2,
            position: 1,
            reps: null,
            weightKg: null,
            durationS: 40,
            distanceM: 300,
          },
        ],
      },
    ]);
  });

  it("counts rows that break today's rules instead of leaving them out silently", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [long] = (await api().ensureExercises(["Long", "Fine"])).exercises;
    const training = await api().createTraining(newTraining());
    const { workout } = await api().startTraining(training.id, { date: "2026-12-20" });
    const broken = await api().createWorkout(newWorkout());
    // Written past the services, like a row from before a limit existed.
    await db()
      .update(exercises)
      .set({ name: "x".repeat(81) })
      .where(eq(exercises.id, long.id));
    await db().update(trainings).set({ rounds: 101 }).where(eq(trainings.id, training.id));
    await db()
      .update(workouts)
      .set({ notes: "Private ".repeat(300) })
      .where(eq(workouts.id, broken.id));

    const { data, skipped } = await exported();
    expect(skipped).toEqual({ exercises: 1, trainings: 1, workouts: 1 });
    expect(data.exercises.map((e) => e.name)).toEqual(["Fine"]);
    expect(data.trainings).toEqual([]);
    // Its training isn't in the file, so the session doesn't name it.
    expect(data.workouts.map((w) => [w.id, w.trainingId])).toEqual([[workout.id, null]]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Private");
    warn.mockRestore();
  });

  it("leaves out a deleted exercise that only deleted rows use", async () => {
    const [inSession, inTraining] = (await api().ensureExercises(["In session", "In training"]))
      .exercises;
    const session = await api().createWorkout(newWorkout({ sets: [newSet(inSession.id)] }));
    const training = await api().createTraining(
      newTraining({ exercises: [{ exerciseId: inTraining.id, reps: 5, weightKg: null }] }),
    );
    await api().deleteWorkout(session.id);
    await api().deleteTraining(training.id);
    for (const { id } of [inSession, inTraining]) await api().deleteExercise(id);
    expect((await exported()).data).toEqual({ exercises: [], trainings: [], workouts: [] });
  });

  it("has a deleted exercise only while something in the file uses it", async () => {
    const [inSession, inTraining, unused] = (
      await api().ensureExercises(["In session", "In training", "Unused"])
    ).exercises;
    await api().createWorkout(newWorkout({ sets: [newSet(inSession.id)] }));
    await api().createTraining(
      newTraining({ exercises: [{ exerciseId: inTraining.id, reps: 5, weightKg: null }] }),
    );
    for (const { id } of [inSession, inTraining, unused]) await api().deleteExercise(id);

    const names = (await exported()).data.exercises.map((e) => [e.name, e.deletedAt]);
    expect(names).toHaveLength(2);
    expect(names).toEqual(
      expect.arrayContaining([
        ["In session", "2026-12-23T08:00:00.000Z"],
        ["In training", "2026-12-23T08:00:00.000Z"],
      ]),
    );
  });

  it("is a download that nothing stores", async () => {
    const response = await get();
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="morgenmachich-backup-training-2026-12-2\d\.json"$/,
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect((await response.json()).data).toEqual({ exercises: [], trainings: [], workouts: [] });
  });

  it("never has another user's data", async () => {
    const owner = state.userId;
    state.userId = await createTestUser(db(), "Other");
    const [theirs] = (await api().ensureExercises(["Theirs"])).exercises;
    await api().createTraining(
      newTraining({ exercises: [{ exerciseId: theirs.id, reps: 5, weightKg: null }] }),
    );
    await api().createWorkout(newWorkout({ sets: [newSet(theirs.id)] }));
    state.userId = owner;
    expect((await exported()).data).toEqual({ exercises: [], trainings: [], workouts: [] });
  });
});

describe("access (#636)", () => {
  it("refuses a key with every scope, also the owner's", async () => {
    await api().createTraining(newTraining({ name: "Secret plan" }));
    const response = await get("", { Authorization: `Bearer mmi_${"a".repeat(43)}` });
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("Secret plan");
  });

  it("answers another user like an unknown path, before the query is read", async () => {
    state.userId = await createTestUser(db(), "Stranger");
    const expected = await (await unknown.GET()).json();
    for (const response of [await get(), await get("?x=1")]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(expected);
    }
  });

  it("needs a session and takes no parameters", async () => {
    expect((await get("?x=1")).status).toBe(422);
    state.userId = null;
    expect((await get()).status).toBe(401);
  });
});

describe("the task backup (#636)", () => {
  it("has no training data, also for the owner", async () => {
    await api().createTask(newTask({ title: "A task" }));
    const [squat] = (await api().ensureExercises(["Goblet squat"])).exercises;
    await api().createTraining(newTraining({ name: "Secret plan" }));
    await api().createWorkout(newWorkout({ title: "Secret session", sets: [newSet(squat.id)] }));
    const response = await taskBackup.GET(new Request("http://localhost/api/v1/backup"), noParams);
    const text = await response.text();
    expect(text).toContain("A task");
    expect(text).not.toMatch(/Secret|Goblet/);
    expect(Object.keys(JSON.parse(text).data).sort()).toEqual([
      "dashboardEntries",
      "labels",
      "settings",
      "taskSeries",
      "tasks",
    ]);
  });
});
