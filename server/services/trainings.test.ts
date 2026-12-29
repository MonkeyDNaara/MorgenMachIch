import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, NewWorkout } from "@/lib/types/training";
import { trainingExercises, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services, type Services } from "@/server/services";
import { ConflictError, NotFoundError, ValidationError } from "@/server/services/errors";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSet, newTraining, newWorkout } from "@/server/test/fixtures";

let db: Database;
let close: () => Promise<void>;
let me: Services;
let other: Services;
let squat: Exercise;
let row: Exercise;
let bug: Exercise;

/** Only `Date` is faked, so PGlite's own timers keep running. */
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-22T08:00:00Z");
  me = services({ db, userId: await createTestUser(db, "Me"), source: "ui" });
  other = services({ db, userId: await createTestUser(db, "Other"), source: "ui" });
  // The feeds need a settings row (#412); a real user gets it right after sign-in.
  for (const api of [me, other]) await api.updateSettings({ timeZone: "Europe/Berlin" });
  [squat, row, bug] = (
    await me.ensureExercises(["Goblet squat", "One-arm row", "Dead bug"])
  ).exercises;
});
afterEach(() => vi.useRealTimers());

const plan = (exercise: Exercise, weightKg: number | null = null, reps: number | null = 12) => ({
  exerciseId: exercise.id,
  reps,
  weightKg,
});

/** A completed session without a training, as they were logged before #570. */
async function completed(overrides: Partial<NewWorkout> = {}) {
  const { id } = await me.createWorkout(newWorkout({ title: "Full body", ...overrides }));
  return me.completeWorkout(id);
}

/** Starts a session, does a squat with each weight, and completes it at `iso`. */
async function finishWith(trainingId: string, iso: string, weights: number[]) {
  at(iso);
  const { workout } = await me.startTraining(trainingId, { date: iso.slice(0, 10) });
  const sets = weights.map((weightKg, i) => newSet(squat.id, { round: i + 1, weightKg }));
  await me.updateWorkout(workout.id, { rounds: weights.length, sets });
  await me.completeWorkout(workout.id);
}

const startWeights = async (trainingId: string) =>
  (await me.startTraining(trainingId, { date: "2026-12-22" })).workout.sets.map((s) => s.weightKg);

/** The error of a refused call, to check its paths. */
async function refused(promise: Promise<unknown>): Promise<ValidationError> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ValidationError);
  return error as ValidationError;
}

/**
 * The database, but workout `id` becomes completed between the start's lookup of the open
 * session (which selects two columns) and its second read (which selects whole rows).
 */
function completingAfterLookup(id: string): Database {
  const intercept = (tx: Database): Database =>
    new Proxy(tx, {
      get(target, key) {
        if (key !== "select") return Reflect.get(target, key, target);
        return (fields?: Record<string, unknown>) => {
          const query = fields ? target.select(fields as never) : target.select();
          if (!fields || !("trainingId" in fields)) return query;
          return {
            from: (table: never) => ({
              where: (where: never) => ({
                orderBy: async (...order: never[]) => {
                  const rows = await query
                    .from(table)
                    .where(where)
                    .orderBy(...order);
                  await target
                    .update(workouts)
                    .set({ status: "completed", completedAt: new Date() })
                    .where(eq(workouts.id, id));
                  return rows;
                },
              }),
            }),
          };
        };
      },
    });
  return new Proxy(db, {
    get(target, key) {
      if (key !== "transaction") return Reflect.get(target, key, target);
      return (run: (tx: Database) => Promise<unknown>) =>
        target.transaction((tx) => run(intercept(tx)));
    },
  });
}

describe("create and list", () => {
  it("round-trips a training with its exercises in order", async () => {
    const created = await me.createTraining(
      newTraining({
        name: " Full body ",
        exercises: [plan(row, 12.5), plan(squat, 14), plan(bug)],
      }),
    );
    expect(created).toMatchObject({ name: "Full body", workS: 40, rounds: 3, openWorkoutId: null });
    expect(created.exercises.map((e) => e.exerciseId)).toEqual([row.id, squat.id, bug.id]);
    expect(await me.getTrainings()).toEqual([created]);
  });

  it("shows nobody else's trainings", async () => {
    const mine = await me.createTraining(newTraining());
    expect(await other.getTrainings()).toEqual([]);
    await expect(other.updateTraining(mine.id, { name: "X" })).rejects.toThrow(NotFoundError);
    await expect(other.deleteTraining(mine.id)).rejects.toThrow(NotFoundError);
    await expect(other.startTraining(mine.id, { date: "2026-12-22" })).rejects.toThrow(
      NotFoundError,
    );
    await expect(other.getTrainingWorkouts(mine.id)).rejects.toThrow(NotFoundError);
  });

  it("refuses a name that is taken (trimmed, case ignored) and saves nothing", async () => {
    await me.createTraining(newTraining());
    const error = await refused(me.createTraining(newTraining({ name: " FULL Body " })));
    expect(error.issues[0].path).toBe("name");
    expect(await me.getTrainings()).toHaveLength(1);
    await expect(other.createTraining(newTraining())).resolves.toBeDefined();
  });

  it("refuses foreign, deleted and malformed exercises and saves nothing", async () => {
    const [foreign] = (await other.ensureExercises(["Swing"])).exercises;
    await me.deleteExercise(bug.id);
    for (const id of [foreign.id, bug.id, "nope"]) {
      const error = await refused(
        me.createTraining(
          newTraining({ exercises: [{ exerciseId: id, reps: null, weightKg: null }] }),
        ),
      );
      expect(error.issues[0].path).toBe("exercises");
    }
    expect(await me.getTrainings()).toEqual([]);
  });

  it("refuses more sets than a session can hold", async () => {
    const exercises = Array.from({ length: 6 }, () => plan(squat));
    const error = await refused(me.createTraining(newTraining({ rounds: 100, exercises })));
    expect(error.issues[0].path).toBe("exercises");
  });

  it("treats a malformed id like a missing training", async () => {
    await expect(me.updateTraining("nope", {})).rejects.toThrow(NotFoundError);
    await expect(me.deleteTraining("nope")).rejects.toThrow(NotFoundError);
    await expect(me.startTraining("nope", { date: "2026-12-22" })).rejects.toThrow(NotFoundError);
  });
});

describe("completed sessions with the same name", () => {
  it("join a new training, trimmed and case ignored; others stay as they are", async () => {
    const same = await completed({ title: "full BODY" });
    const different = await completed({ title: "Legs" });
    const untitled = await completed({ title: null });
    const draft = await me.createWorkout(newWorkout({ title: "Full body" }));
    const training = await me.createTraining(newTraining());
    expect((await me.getTrainingWorkouts(training.id)).map((w) => w.id)).toEqual([same.id]);
    expect(training.openWorkoutId).toBeNull();
    expect((await me.getTrainings())[0].openWorkoutId).toBeNull();
    const kept = await me.getWorkouts();
    expect(kept).toHaveLength(4);
    for (const workout of [same, different, untitled, draft]) expect(kept).toContainEqual(workout);
  });

  it("are not touched when they are another user's", async () => {
    const theirs = await other.createWorkout(newWorkout({ title: "Full body" }));
    await other.completeWorkout(theirs.id);
    const training = await me.createTraining(newTraining());
    expect(await me.getTrainingWorkouts(training.id)).toEqual([]);
  });

  it("join when a training is renamed to their name", async () => {
    const legs = await completed({ title: "Legs" });
    const training = await me.createTraining(newTraining());
    await me.updateTraining(training.id, { name: "legs" });
    expect((await me.getTrainingWorkouts(training.id)).map((w) => w.id)).toEqual([legs.id]);
  });

  it("don't show up in the changes feed again when they are assigned or released", async () => {
    await completed();
    at("2026-12-22T09:00:00Z");
    const training = await me.createTraining(newTraining());
    await me.deleteTraining(training.id);
    const feed = await me.listWorkoutChanges("2026-12-22T08:30:00Z", new Date(), {
      status: "completed",
    });
    expect(feed.items).toEqual([]);
    expect(feed.deleted).toEqual([]);
  });
});

describe("update", () => {
  it("leaves completed sessions unchanged", async () => {
    const training = await me.createTraining(newTraining({ exercises: [plan(squat, 10)] }));
    const { workout } = await me.startTraining(training.id, { date: "2026-12-22" });
    const done = await me.completeWorkout(workout.id);
    at("2026-12-23T08:00:00Z");
    const updated = await me.updateTraining(training.id, {
      name: "Upper body",
      exercises: [plan(row, 20)],
    });
    expect(updated).toMatchObject({ name: "Upper body", updatedAt: "2026-12-23T08:00:00.000Z" });
    expect(await me.getTrainings()).toEqual([updated]);
    expect(await me.getTrainingWorkouts(training.id)).toEqual([done]);
    expect(done).toMatchObject({ title: "Full body", sets: [{ weightKg: 10 }, {}, {}] });
  });

  it("keeps the exercises when only other fields change, and ignores undefined fields", async () => {
    const training = await me.createTraining(newTraining({ exercises: [plan(squat, 10)] }));
    const updated = await me.updateTraining(training.id, { rounds: 4, name: undefined });
    expect(updated).toMatchObject({ rounds: 4, name: "Full body", exercises: training.exercises });
  });

  it("keeps an exercise that was deleted meanwhile, but takes no other deleted one", async () => {
    const training = await me.createTraining(newTraining({ exercises: [plan(squat)] }));
    await me.deleteExercise(squat.id);
    await me.deleteExercise(row.id);
    await expect(
      me.updateTraining(training.id, { exercises: [plan(squat, 16)] }),
    ).resolves.toMatchObject({ exercises: [{ weightKg: 16 }] });
    await refused(me.updateTraining(training.id, { exercises: [plan(row)] }));
    expect((await me.getTrainings())[0].exercises).toEqual([plan(squat, 16)]);
  });

  it("finds the training by an id in upper case and doesn't clash with itself", async () => {
    const training = await me.createTraining(newTraining());
    const updated = await me.updateTraining(training.id.toUpperCase(), { rounds: 4 });
    expect(updated).toMatchObject({ id: training.id, rounds: 4 });
    expect(await me.getTrainings()).toEqual([updated]);
  });

  it("refuses a taken name, but allows another spelling of its own", async () => {
    const training = await me.createTraining(newTraining());
    await me.createTraining(newTraining({ name: "Legs" }));
    expect((await refused(me.updateTraining(training.id, { name: "LEGS" }))).issues[0].path).toBe(
      "name",
    );
    await expect(me.updateTraining(training.id, { name: "FULL BODY" })).resolves.toMatchObject({
      name: "FULL BODY",
    });
  });
});

describe("delete", () => {
  it("discards the open session, and a new training with the name takes the completed ones over", async () => {
    const training = await me.createTraining(newTraining({ exercises: [plan(squat, 10)] }));
    const first = await me.startTraining(training.id, { date: "2026-12-21" });
    // Only sets with reps are progress (#574).
    await me.updateWorkout(first.workout.id, {
      sets: first.workout.sets.map((set) => ({ ...set, reps: 10 })),
    });
    const done = await me.completeWorkout(first.workout.id);
    const { workout: open } = await me.startTraining(training.id, { date: "2026-12-22" });
    at("2026-12-22T09:00:00Z");
    await me.deleteTraining(training.id);
    expect(await me.getTrainings()).toEqual([]);
    expect(await me.getWorkouts()).toEqual([done]);
    const feed = await me.listWorkoutChanges("2026-12-22T08:30:00Z", new Date());
    expect(feed.deleted.map((d) => d.id)).toEqual([open.id]);
    expect(feed.items).toEqual([]);
    expect(await me.getProgression(squat.id)).toHaveLength(1);
    await expect(me.deleteTraining(training.id)).rejects.toThrow(NotFoundError);
    const again = await me.createTraining(newTraining());
    expect(await me.getTrainingWorkouts(again.id)).toEqual([done]);
  });
});

describe("start", () => {
  it("copies the training into a draft, with empty reps in every round", async () => {
    const training = await me.createTraining(
      newTraining({ rounds: 2, exercises: [plan(squat, 14), plan(bug)] }),
    );
    const { workout, created } = await me.startTraining(training.id, { date: "2026-12-22" });
    expect(created).toBe(true);
    expect(workout).toMatchObject({
      date: "2026-12-22",
      title: "Full body",
      status: "draft",
      workS: 40,
      restS: 20,
      rounds: 2,
    });
    expect(workout.sets).toEqual([
      newSet(squat.id, { round: 1, position: 0, reps: null, weightKg: 14 }),
      newSet(bug.id, { round: 1, position: 1, reps: null }),
      newSet(squat.id, { round: 2, position: 0, reps: null, weightKg: 14 }),
      newSet(bug.id, { round: 2, position: 1, reps: null }),
    ]);
    expect(await me.getWorkout(workout.id)).toEqual(workout);
    expect((await me.getTrainings())[0].openWorkoutId).toBe(workout.id);
  });

  it("returns the open session instead of a second one", async () => {
    const training = await me.createTraining(newTraining());
    const first = await me.startTraining(training.id, { date: "2026-12-21" });
    const second = await me.startTraining(training.id, { date: "2026-12-22" });
    expect(second).toEqual({ workout: first.workout, created: false });
    expect(await me.getWorkouts()).toHaveLength(1);
  });

  it("starts a new one when the open session is completed in the same moment", async () => {
    const training = await me.createTraining(newTraining());
    const first = await me.startTraining(training.id, { date: "2026-12-21" });
    // PGlite has one connection: complete it right after the start has looked the training up.
    const racing = services({ ...me.ctx, db: completingAfterLookup(first.workout.id) });
    const second = await racing.startTraining(training.id, { date: "2026-12-22" });
    expect(second.created).toBe(true);
    expect(second.workout).toMatchObject({ status: "draft", date: "2026-12-22" });
    expect((await me.getTrainingWorkouts(training.id)).map((w) => w.id)).toEqual([
      first.workout.id,
    ]);
  });

  it("refuses the undo of a session while the next one is open (#573)", async () => {
    const training = await me.createTraining(newTraining());
    const first = await me.startTraining(training.id, { date: "2026-12-22" });
    await me.completeWorkout(first.workout.id);
    const second = await me.startTraining(training.id, { date: "2026-12-22" });
    await expect(me.reopenWorkout(first.workout.id)).rejects.toThrow(ConflictError);
    expect(await me.reopenWorkout(second.workout.id)).toEqual(second.workout);
    expect((await me.getWorkout(first.workout.id))?.status).toBe("completed");
    // Another training's open session is no reason to refuse.
    const other = await me.createTraining(newTraining({ name: "Other" }));
    await me.startTraining(other.id, { date: "2026-12-22" });
    await me.deleteWorkout(second.workout.id);
    expect((await me.reopenWorkout(first.workout.id)).status).toBe("draft");
    const reopened = (await me.getTrainings()).find((t) => t.id === training.id);
    expect(reopened?.openWorkoutId).toBe(first.workout.id);
  });

  it("starts a new one after the open session was discarded", async () => {
    const training = await me.createTraining(newTraining());
    const first = await me.startTraining(training.id, { date: "2026-12-22" });
    await me.deleteWorkout(first.workout.id);
    expect((await me.getTrainings())[0].openWorkoutId).toBeNull();
    const second = await me.startTraining(training.id, { date: "2026-12-22" });
    expect(second.created).toBe(true);
    expect(await me.getTrainingWorkouts(training.id)).toEqual([]);
  });

  it("takes the heaviest weight of the last session, and the plan for an added exercise", async () => {
    const training = await me.createTraining(
      newTraining({ rounds: 1, exercises: [plan(squat, 10)] }),
    );
    await finishWith(training.id, "2026-12-22T09:00:00Z", [30]);
    await finishWith(training.id, "2026-12-22T10:00:00Z", [12, 16, 14]);
    at("2026-12-22T11:00:00Z");
    await me.updateTraining(training.id, { exercises: [plan(squat, 10), plan(row, 20)] });
    expect(await startWeights(training.id)).toEqual([16, 20]);
  });

  describe("the newer weight counts (#573)", () => {
    const withSquat = (weightKg: number | null) => ({ exercises: [plan(squat, weightKg)] });
    async function afterSession() {
      const training = await me.createTraining(newTraining({ rounds: 1, ...withSquat(10) }));
      await finishWith(training.id, "2026-12-22T09:00:00Z", [14]);
      at("2026-12-22T10:00:00Z");
      return training.id;
    }

    it("a weight changed in the training after the last session wins", async () => {
      const id = await afterSession();
      await me.updateTraining(id, withSquat(16));
      expect(await startWeights(id)).toEqual([16]);
    });

    it("other changes to the training keep the last session's weight", async () => {
      const id = await afterSession();
      await me.updateTraining(id, { name: "Renamed" });
      await me.updateTraining(id, { exercises: [{ ...plan(squat, 10), reps: 8 }] });
      expect(await startWeights(id)).toEqual([14]);
    });

    it("the next session wins again, also after an unrelated change", async () => {
      const id = await afterSession();
      await me.updateTraining(id, withSquat(16));
      await finishWith(id, "2026-12-22T11:00:00Z", [18]);
      at("2026-12-22T12:00:00Z");
      await me.updateTraining(id, { exercises: [plan(row, 5), plan(squat, 16)] });
      expect(await startWeights(id)).toEqual([5, 18]);
    });

    it("a weight that was removed from the training doesn't clear the last one", async () => {
      const id = await afterSession();
      await me.updateTraining(id, withSquat(null));
      expect(await startWeights(id)).toEqual([14]);
    });

    it("a weight changed during the session counts for the next one", async () => {
      const id = await afterSession();
      const { workout } = await me.startTraining(id, { date: "2026-12-22" });
      at("2026-12-22T10:30:00Z");
      await me.updateTraining(id, withSquat(16));
      at("2026-12-22T11:00:00Z");
      await me.completeWorkout(workout.id);
      expect(await startWeights(id)).toEqual([16]);
    });

    it("undoing and finishing the last session again keeps the change", async () => {
      const id = await afterSession();
      await me.updateTraining(id, withSquat(16));
      at("2026-12-22T11:00:00Z");
      const [last] = await me.getTrainingWorkouts(id);
      await me.reopenWorkout(last.id);
      await me.completeWorkout(last.id);
      expect(await startWeights(id)).toEqual([16]);
    });

    it("a change in the same moment as the start leaves the last session's weight", async () => {
      const training = await me.createTraining(newTraining({ rounds: 1, ...withSquat(10) }));
      await finishWith(training.id, "2026-12-22T08:00:00Z", [14]);
      expect(await startWeights(training.id)).toEqual([14]);
    });

    it("a new training starts with its own weight, not that of older sessions it takes over", async () => {
      await completed({ sets: [newSet(squat.id, { weightKg: 30 })] });
      at("2026-12-22T09:00:00Z");
      const training = await me.createTraining(newTraining({ rounds: 1, ...withSquat(10) }));
      expect(await me.getTrainingWorkouts(training.id)).toHaveLength(1);
      expect(await startWeights(training.id)).toEqual([10]);
    });

    it("trainings from before the column take the last session's weight", async () => {
      const id = await afterSession();
      await db.update(trainingExercises).set({ weightChangedAt: null });
      expect(await startWeights(id)).toEqual([14]);
    });
  });

  it("still starts when one of its exercises was deleted", async () => {
    const training = await me.createTraining(newTraining({ rounds: 1, exercises: [plan(squat)] }));
    await me.deleteExercise(squat.id);
    const { workout } = await me.startTraining(training.id, { date: "2026-12-22" });
    expect(workout.sets).toHaveLength(1);
  });

  it("refuses an invalid day and saves nothing", async () => {
    const training = await me.createTraining(newTraining());
    const error = await refused(me.startTraining(training.id, { date: "22.12.2026" }));
    expect(error.issues[0].path).toBe("date");
    expect(await me.getWorkouts()).toEqual([]);
  });

  it("keeps the training when the running session is edited", async () => {
    const training = await me.createTraining(newTraining({ exercises: [plan(squat, 10)] }));
    const { workout } = await me.startTraining(training.id, { date: "2026-12-22" });
    await me.updateWorkout(workout.id, { sets: [newSet(row.id, { weightKg: 50 })] });
    const [saved] = await db.select().from(workouts).where(eq(workouts.id, workout.id));
    expect(saved.trainingId).toBe(training.id);
    expect((await me.getTrainings())[0].exercises).toEqual(training.exercises);
  });
});

describe("last sessions", () => {
  it("returns the 10 newest of 12, newest first, without the open one", async () => {
    for (let day = 1; day <= 12; day++) {
      await completed({ date: `2026-12-${String(day).padStart(2, "0")}` });
    }
    const training = await me.createTraining(newTraining());
    await me.startTraining(training.id, { date: "2026-12-22" });
    const days = (await me.getTrainingWorkouts(training.id)).map((w) => w.date);
    expect(days).toHaveLength(10);
    expect(days[0]).toBe("2026-12-12");
    expect(days[9]).toBe("2026-12-03");
    expect(await me.getTrainingWorkouts(training.id, 2)).toHaveLength(2);
  });

  it("refuses a limit outside 1 to 50", async () => {
    const training = await me.createTraining(newTraining());
    for (const limit of [0, 51, 1.5]) {
      expect((await refused(me.getTrainingWorkouts(training.id, limit))).issues[0].path).toBe(
        "limit",
      );
    }
  });
});

describe("warm-up mark (#615)", () => {
  const LATER = "2026-12-22T09:00:00Z";
  const SINCE = "2026-12-22T08:30:00Z";
  const feed = () => me.listWorkoutChanges(SINCE, new Date());
  const marks = async () => (await me.getWorkouts()).map((w) => w.isWarmup);

  /** A training with one finished and one open session, both from 08:00. */
  async function withSessions(isWarmup: boolean) {
    const training = await me.createTraining(newTraining({ isWarmup, exercises: [plan(squat)] }));
    const { workout } = await me.startTraining(training.id, { date: "2026-12-21" });
    await me.updateWorkout(workout.id, { sets: [newSet(squat.id, { reps: 9, weightKg: 12.5 })] });
    const done = await me.completeWorkout(workout.id);
    const { workout: open } = await me.startTraining(training.id, { date: "2026-12-22" });
    at(LATER);
    return { training, done, open };
  }

  it("is off without a value, and stored when it is sent", async () => {
    const normal = await me.createTraining(newTraining());
    const warmup = await me.createTraining(newTraining({ name: "Warm-up", isWarmup: true }));
    expect([normal.isWarmup, warmup.isWarmup]).toEqual([false, true]);
    const stored = await me.getTrainings();
    expect(stored).toHaveLength(2);
    expect(stored).toEqual(expect.arrayContaining([normal, warmup]));
  });

  it("refuses anything but true or false and saves nothing", async () => {
    const { training } = await withSessions(true);
    for (const isWarmup of ["yes", 1, null]) {
      const error = await refused(me.updateTraining(training.id, { rounds: 9, isWarmup } as never));
      expect(error.issues[0].path).toBe("isWarmup");
    }
    expect(await me.getTrainings()).toMatchObject([{ rounds: 3, isWarmup: true }]);
    expect(await marks()).toEqual([true, true]);
  });

  it("is copied into a started session", async () => {
    const training = await me.createTraining(newTraining({ isWarmup: true }));
    const { workout } = await me.startTraining(training.id, { date: "2026-12-22" });
    expect(workout.isWarmup).toBe(true);
    expect(await me.getWorkout(workout.id)).toEqual(workout);
  });

  it.each([true, false])(
    "set to %s, it reaches every session and the feed, and keeps their values",
    async (isWarmup) => {
      const { training, done, open } = await withSessions(!isWarmup);
      const updated = await me.updateTraining(training.id, { isWarmup });
      expect(updated.isWarmup).toBe(isWarmup);
      const changed = { isWarmup, updatedAt: "2026-12-22T09:00:00.000Z" };
      expect(await me.getWorkout(done.id)).toEqual({ ...done, ...changed });
      expect(await me.getWorkout(open.id)).toEqual({ ...open, ...changed });
      expect((await feed()).items.map((w) => w.id).sort()).toEqual([done.id, open.id].sort());
    },
  );

  it("leaves other trainings' sessions and other users alone", async () => {
    const { training } = await withSessions(false);
    const legs = await me.createTraining(newTraining({ name: "Legs" }));
    const { workout } = await me.startTraining(legs.id, { date: "2026-12-22" });
    await expect(other.updateTraining(training.id, { isWarmup: true })).rejects.toThrow(
      NotFoundError,
    );
    await me.updateTraining(training.id, { isWarmup: true });
    expect(await me.getWorkout(workout.id)).toEqual(workout);
  });

  it("another change, or the same mark again, leaves the sessions as they are", async () => {
    const { training, done, open } = await withSessions(true);
    const updated = await me.updateTraining(training.id, { rounds: 5 });
    expect(updated.isWarmup).toBe(true);
    await me.updateTraining(training.id, { isWarmup: true });
    expect(await me.getWorkout(done.id)).toEqual(done);
    expect(await me.getWorkout(open.id)).toEqual(open);
    expect((await feed()).items).toEqual([]);
  });

  it("changes no session when the rest of the patch is refused", async () => {
    const { training, done, open } = await withSessions(false);
    const [foreign] = (await other.ensureExercises(["Swing"])).exercises;
    await refused(me.updateTraining(training.id, { isWarmup: true, exercises: [plan(foreign)] }));
    expect((await me.getTrainings())[0].isWarmup).toBe(false);
    expect(await me.getWorkout(done.id)).toEqual(done);
    expect(await me.getWorkout(open.id)).toEqual(open);
    expect((await feed()).items).toEqual([]);
  });

  it("stays on finished sessions when the training is deleted", async () => {
    const { training, done } = await withSessions(true);
    await me.deleteTraining(training.id);
    expect(await me.getWorkouts()).toEqual([done]);
    expect(done.isWarmup).toBe(true);
  });

  it("is taken over by sessions assigned by name; the feed gets only changed ones", async () => {
    const session = await completed();
    at(LATER);
    const warmup = await me.createTraining(newTraining({ isWarmup: true }));
    expect(await me.getWorkouts()).toEqual([
      { ...session, isWarmup: true, updatedAt: "2026-12-22T09:00:00.000Z" },
    ]);
    expect((await feed()).items.map((w) => w.id)).toEqual([session.id]);

    // Released with its mark, and taken over again by one with the same mark: nothing changed.
    await me.deleteTraining(warmup.id);
    at("2026-12-22T10:00:00Z");
    await me.createTraining(newTraining({ isWarmup: true }));
    expect((await me.getWorkouts())[0].updatedAt).toBe("2026-12-22T09:00:00.000Z");
  });

  it("renamed and marked at once, old and newly assigned sessions follow", async () => {
    await withSessions(false);
    await completed({ title: "Mobility" });
    const [training] = await me.getTrainings();
    await me.updateTraining(training.id, { name: "Mobility", isWarmup: true });
    expect(await marks()).toEqual([true, true, true]);
  });

  it("can't be changed through the session", async () => {
    const { open } = await withSessions(true);
    await me.updateWorkout(open.id, { notes: "x", isWarmup: false } as never);
    expect(await me.getWorkout(open.id)).toMatchObject({ notes: "x", isWarmup: true });
  });

  it("keeps warm-ups out of an exercise's progression", async () => {
    const { training } = await withSessions(true);
    const normal = await completed({ sets: [newSet(squat.id, { reps: 8, weightKg: 20 })] });
    const ids = async () => (await me.getProgression(squat.id)).map((p) => p.workoutId);
    expect(await ids()).toEqual([normal.id]);
    await me.updateTraining(training.id, { isWarmup: false });
    expect(await ids()).toHaveLength(2);
  });
});
