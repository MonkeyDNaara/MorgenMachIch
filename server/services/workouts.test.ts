import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@/lib/types/training";
import type { Database } from "@/server/db/types";
import { ConflictError, NotFoundError, ValidationError } from "@/server/services/errors";
import { exerciseServices } from "@/server/services/exercises";
import { workoutServices } from "@/server/services/workouts";
import { settingsServices } from "@/server/services/settings";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSet, newWorkout } from "@/server/test/fixtures";

let db: Database;
let close: () => Promise<void>;
let me: ReturnType<typeof workoutServices> & ReturnType<typeof exerciseServices>;
let other: ReturnType<typeof workoutServices> & ReturnType<typeof exerciseServices>;
let six: Exercise[];

/** Only `Date` is faked, so PGlite's own timers keep running; every test sets its clock. */
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-10T08:00:00Z");
  const ctx = (userId: string) => ({ db, userId, source: "ui" as const });
  const mine = ctx(await createTestUser(db, "Me"));
  const theirs = ctx(await createTestUser(db, "Other"));
  me = { ...workoutServices(mine), ...exerciseServices(mine) };
  other = { ...workoutServices(theirs), ...exerciseServices(theirs) };
  // The feeds need a settings row (#412); a real user gets it right after sign-in.
  for (const owner of [mine, theirs]) {
    await settingsServices(owner).updateSettings({ timeZone: "Europe/Berlin" });
  }
  ({ exercises: six } = await me.ensureExercises([
    "Goblet squat",
    "One-arm row",
    "Reverse lunges",
    "Push-ups",
    "Romanian deadlift",
    "Dead bug",
  ]));
});
afterEach(() => vi.useRealTimers());

/** 3 rounds × 6 exercises, reps 10 + round, 14 kg on the first exercise. */
function circuitSets() {
  return [3, 1, 2].flatMap((round) =>
    six.map((exercise, position) =>
      newSet(exercise.id, {
        round,
        position,
        reps: 10 + round,
        weightKg: position === 0 ? 14 : null,
        durationS: 40,
      }),
    ),
  );
}

describe("create and read", () => {
  it("round-trips a circuit with 18 sets in round and position order", async () => {
    const created = await me.createWorkout(newWorkout({ sets: circuitSets() }));
    expect(created.status).toBe("draft");
    const read = await me.getWorkout(created.id);
    expect(read?.sets).toHaveLength(18);
    expect(read?.sets.map((s) => `${s.round}:${s.position}`).slice(0, 7)).toEqual([
      "1:0",
      "1:1",
      "1:2",
      "1:3",
      "1:4",
      "1:5",
      "2:0",
    ]);
    expect(read?.sets[0]).toMatchObject({ reps: 11, weightKg: 14, durationS: 40 });
    expect(read).toEqual({ ...created, sets: read?.sets });
  });

  it("refuses two sets in the same round and position and saves nothing", async () => {
    const set = newSet(six[0].id);
    await expect(me.createWorkout(newWorkout({ sets: [set, set] }))).rejects.toThrow(
      ValidationError,
    );
    expect(await me.getWorkouts()).toEqual([]);
  });

  it("refuses a set with another user's exercise and saves nothing", async () => {
    const [foreign] = (await other.ensureExercises(["Swing"])).exercises;
    const error = await me
      .createWorkout(newWorkout({ sets: [newSet(foreign.id)] }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).issues[0].path).toBe("sets");
    expect(await me.getWorkouts()).toEqual([]);
  });

  it("refuses a deleted or malformed exercise id for a new workout", async () => {
    await me.deleteExercise(six[5].id);
    await expect(me.createWorkout(newWorkout({ sets: [newSet(six[5].id)] }))).rejects.toThrow(
      ValidationError,
    );
    await expect(me.createWorkout(newWorkout({ sets: [newSet("nope")] }))).rejects.toThrow(
      ValidationError,
    );
  });

  it("lists newest day first and filters by status", async () => {
    const older = await me.createWorkout(newWorkout({ date: "2026-12-08" }));
    const newer = await me.createWorkout(newWorkout({ date: "2026-12-10" }));
    await me.completeWorkout(older.id);
    expect((await me.getWorkouts()).map((w) => w.id)).toEqual([newer.id, older.id]);
    expect((await me.getWorkouts({ status: "completed" })).map((w) => w.id)).toEqual([older.id]);
    expect((await me.getWorkouts({ status: "draft" })).map((w) => w.id)).toEqual([newer.id]);
  });
});

describe("update", () => {
  it("replaces all sets when sets are given", async () => {
    const created = await me.createWorkout(newWorkout({ sets: circuitSets() }));
    const updated = await me.updateWorkout(created.id, {
      sets: [newSet(six[0].id, { reps: 16 })],
    });
    expect(updated.sets).toEqual([newSet(six[0].id, { reps: 16 })]);
    expect((await me.getWorkout(created.id))?.sets).toEqual(updated.sets);
  });

  it("keeps the sets when only other fields change, and ignores undefined fields", async () => {
    const created = await me.createWorkout(newWorkout({ sets: circuitSets() }));
    at("2026-12-10T08:05:00Z");
    const updated = await me.updateWorkout(created.id, { notes: "Heavy", title: undefined });
    expect(updated).toMatchObject({ notes: "Heavy", title: "Circuit 40/20" });
    expect(updated.sets).toHaveLength(18);
    expect(updated.updatedAt).toBe("2026-12-10T08:05:00.000Z");
  });

  it("keeps an exercise the workout already used after it was deleted", async () => {
    const created = await me.createWorkout(newWorkout({ sets: [newSet(six[0].id)] }));
    await me.deleteExercise(six[0].id);
    await expect(
      me.updateWorkout(created.id, { sets: [newSet(six[0].id, { reps: 12 })] }),
    ).resolves.toMatchObject({ sets: [{ reps: 12 }] });
    await expect(
      me.updateWorkout(created.id, {
        sets: [newSet(six[0].id), newSet(six[5].id, { position: 1 })],
      }),
    ).resolves.toBeDefined();
  });

  it("refuses an invalid patch and changes nothing", async () => {
    const created = await me.createWorkout(newWorkout({ sets: [newSet(six[0].id)] }));
    await expect(me.updateWorkout(created.id, { workS: 0 })).rejects.toThrow(ValidationError);
    await expect(
      me.updateWorkout(created.id, { sets: [newSet(six[0].id, { reps: -1 })] }),
    ).rejects.toThrow(ValidationError);
    expect(await me.getWorkout(created.id)).toEqual(created);
  });
});

describe("complete", () => {
  it("marks a draft completed with the completion time", async () => {
    const created = await me.createWorkout(newWorkout());
    at("2026-12-10T08:30:00Z");
    const completed = await me.completeWorkout(created.id);
    expect(completed).toMatchObject({
      status: "completed",
      completedAt: "2026-12-10T08:30:00.000Z",
    });
    expect(await me.getWorkout(created.id)).toEqual(completed);
  });

  it("is idempotent: completing again returns it unchanged", async () => {
    const created = await me.createWorkout(newWorkout());
    const first = await me.completeWorkout(created.id);
    at("2026-12-10T09:00:00Z");
    expect(await me.completeWorkout(created.id)).toEqual(first);
  });

  it("moves the workout to the given day, in the list and in the feed (#559)", async () => {
    const created = await me.createWorkout(newWorkout({ date: "2026-12-10" }));
    at("2026-12-15T18:00:00Z");
    const completed = await me.completeWorkout(created.id, { date: "2026-12-15" });
    expect(completed).toMatchObject({ status: "completed", date: "2026-12-15" });
    expect(await me.getWorkouts()).toEqual([completed]);
    const feed = await me.listWorkoutChanges("2026-12-15T00:00:00Z");
    expect(feed.items).toEqual([completed]);
  });

  it("keeps the day without a date (#559)", async () => {
    const created = await me.createWorkout(newWorkout({ date: "2026-12-10" }));
    at("2026-12-15T18:00:00Z");
    expect((await me.completeWorkout(created.id)).date).toBe("2026-12-10");
  });

  it("completing again with another date changes nothing (#559)", async () => {
    const created = await me.createWorkout(newWorkout({ date: "2026-12-10" }));
    const first = await me.completeWorkout(created.id, { date: "2026-12-12" });
    expect(await me.completeWorkout(created.id, { date: "2026-12-15" })).toEqual(first);
    expect(await me.getWorkout(created.id)).toEqual(first);
  });

  it("refuses an invalid date and leaves the draft as it was (#559)", async () => {
    const created = await me.createWorkout(newWorkout());
    for (const date of ["2026-02-30", "15.12.2026", ""]) {
      await expect(me.completeWorkout(created.id, { date })).rejects.toThrow(ValidationError);
    }
    expect(await me.getWorkout(created.id)).toEqual(created);
  });

  it("a correction after completion keeps it completed and shows up in the changes again", async () => {
    const created = await me.createWorkout(newWorkout({ sets: [newSet(six[0].id)] }));
    at("2026-12-10T08:30:00Z");
    await me.completeWorkout(created.id);
    // The cursor is 5 s before the read (overlap on purpose), so read a little later.
    at("2026-12-10T08:40:00Z");
    const firstRead = await me.listWorkoutChanges("2026-12-10T00:00:00Z", new Date(), {
      status: "completed",
    });
    expect(firstRead.items.map((w) => w.id)).toEqual([created.id]);

    at("2026-12-11T07:00:00Z");
    const nothingNew = await me.listWorkoutChanges(firstRead.cursor);
    expect(nothingNew.items).toEqual([]);

    await me.updateWorkout(created.id, { sets: [newSet(six[0].id, { reps: 15 })] });
    const afterCorrection = await me.listWorkoutChanges(firstRead.cursor, new Date(), {
      status: "completed",
    });
    expect(afterCorrection.items).toHaveLength(1);
    expect(afterCorrection.items[0]).toMatchObject({ status: "completed", sets: [{ reps: 15 }] });
  });

  it("the completed filter of the feed leaves drafts out", async () => {
    await me.createWorkout(newWorkout());
    const feed = await me.listWorkoutChanges("2026-12-10T00:00:00Z", new Date(), {
      status: "completed",
    });
    expect(feed.items).toEqual([]);
  });

  it("refuses an unknown status filter", async () => {
    await expect(
      // @ts-expect-error — a client could send anything
      me.getWorkouts({ status: "done" }),
    ).rejects.toThrow(ValidationError);
  });
});

describe("reopen (#433)", () => {
  it("turns a completed workout back into a draft and is idempotent", async () => {
    const created = await me.createWorkout(newWorkout({ sets: [newSet(six[0].id)] }));
    at("2026-12-10T08:30:00Z");
    await me.completeWorkout(created.id);
    at("2026-12-10T08:31:00Z");
    const reopened = await me.reopenWorkout(created.id);
    expect(reopened).toMatchObject({
      status: "draft",
      completedAt: null,
      updatedAt: "2026-12-10T08:31:00.000Z",
    });
    expect(await me.getWorkout(created.id)).toEqual(reopened);
    expect(await me.reopenWorkout(created.id)).toEqual(reopened);
  });

  it("other open workouts are no reason to refuse one without a training (#573)", async () => {
    const created = await me.createWorkout(newWorkout());
    await me.completeWorkout(created.id);
    await me.createWorkout(newWorkout());
    expect((await me.reopenWorkout(created.id)).status).toBe("draft");
  });

  it("never reopens another user's workout", async () => {
    const created = await me.createWorkout(newWorkout());
    await me.completeWorkout(created.id);
    await expect(other.reopenWorkout(created.id)).rejects.toThrow(NotFoundError);
  });
});

describe("delete", () => {
  it("soft-deletes: gone from the list, reported as deleted in the feed", async () => {
    const created = await me.createWorkout(newWorkout());
    at("2026-12-10T09:00:00Z");
    await me.deleteWorkout(created.id);
    expect(await me.getWorkouts()).toEqual([]);
    const feed = await me.listWorkoutChanges("2026-12-10T08:30:00Z");
    expect(feed.deleted).toEqual([{ id: created.id, deletedAt: "2026-12-10T09:00:00.000Z" }]);
    await expect(me.deleteWorkout(created.id)).rejects.toThrow(NotFoundError);
  });
});

describe("discard (#573)", () => {
  it("deletes an open workout, but never a completed one", async () => {
    const created = await me.createWorkout(newWorkout());
    await me.completeWorkout(created.id);
    await expect(me.deleteWorkout(created.id, { draftOnly: true })).rejects.toThrow(ConflictError);
    expect(await me.getWorkouts()).toHaveLength(1);
    await me.reopenWorkout(created.id);
    await expect(other.deleteWorkout(created.id, { draftOnly: true })).rejects.toThrow(
      NotFoundError,
    );
    await me.deleteWorkout(created.id, { draftOnly: true });
    expect(await me.getWorkouts()).toEqual([]);
    await expect(me.deleteWorkout(created.id, { draftOnly: true })).rejects.toThrow(NotFoundError);
  });
});

describe("repeat last training", () => {
  it("builds an unsaved draft with the same exercises, weights and timer settings", async () => {
    const tuesday = await me.createWorkout(newWorkout({ date: "2026-12-08", sets: circuitSets() }));
    await me.completeWorkout(tuesday.id);
    const template = await me.templateFrom(tuesday.id);
    expect(template).toMatchObject({
      title: "Circuit 40/20",
      format: "circuit",
      workS: 40,
      restS: 20,
      rounds: 3,
      sourceWorkoutId: tuesday.id,
    });
    expect(new Set(template.sets.map((s) => s.exerciseId)).size).toBe(6);
    expect(template.sets[0]).toMatchObject({ weightKg: 14, reps: null, lastReps: 11 });
    expect(await me.getWorkouts()).toHaveLength(1);
  });

  it("lastWorkout returns the latest completed one, optionally by title", async () => {
    const circuit = await me.createWorkout(newWorkout({ date: "2026-12-08" }));
    const emom = await me.createWorkout(
      newWorkout({ date: "2026-12-10", title: "EMOM 20", format: "emom" }),
    );
    await me.createWorkout(newWorkout({ date: "2026-12-11" })); // draft, ignored
    await me.completeWorkout(circuit.id);
    await me.completeWorkout(emom.id);
    expect((await me.lastWorkout())?.id).toBe(emom.id);
    expect((await me.lastWorkout({ title: " circuit 40/20 " }))?.id).toBe(circuit.id);
    expect(await me.lastWorkout({ title: "Flow" })).toBeUndefined();
  });
});

describe("progression", () => {
  async function completed(date: string, sets: ReturnType<typeof newSet>[]) {
    const workout = await me.createWorkout(newWorkout({ date, sets }));
    await me.completeWorkout(workout.id);
    return workout;
  }

  it("prefers an entered weight, also 0 kg, over a set without one (#600)", async () => {
    const dips = (await me.ensureExercises(["Dips"])).exercises[0].id;
    await completed("2026-12-01", [
      newSet(dips, { weightKg: null, reps: 15 }),
      newSet(dips, { round: 2, weightKg: 0, reps: 8 }),
    ]);
    expect((await me.getProgression(dips)).map((p) => [p.weightKg, p.reps])).toEqual([[0, 8]]);
  });

  it("returns the top set per completed workout, oldest first", async () => {
    const squat = six[0].id;
    await completed("2026-12-01", [
      newSet(squat, { weightKg: 14, reps: 12 }),
      newSet(squat, { round: 2, weightKg: 14, reps: 15 }),
    ]);
    await completed("2026-12-08", [
      newSet(squat, { weightKg: 19.5, reps: 8 }),
      newSet(squat, { round: 2, weightKg: 14, reps: 16 }),
    ]);
    await me.createWorkout(
      newWorkout({ date: "2026-12-10", sets: [newSet(squat, { weightKg: 25 })] }),
    );
    expect(
      (await me.getProgression(squat)).map(({ date, weightKg, reps }) => ({
        date,
        weightKg,
        reps,
      })),
    ).toEqual([
      { date: "2026-12-01", weightKg: 14, reps: 15 },
      { date: "2026-12-08", weightKg: 19.5, reps: 8 },
    ]);
  });

  it("uses reps for bodyweight exercises and keeps only the last `limit` workouts", async () => {
    const pushups = six[3].id;
    for (const [day, reps] of [
      ["01", 15],
      ["03", 18],
      ["05", 20],
    ] as const) {
      await completed(`2026-12-${day}`, [newSet(pushups, { reps })]);
    }
    expect((await me.getProgression(pushups, 2)).map((p) => p.reps)).toEqual([18, 20]);
  });

  it("ignores sets without reps: a skipped exercise is no progress (#574)", async () => {
    const squat = six[0].id;
    await completed("2026-12-01", [
      newSet(squat, { weightKg: 14, reps: 12 }),
      newSet(squat, { round: 2, weightKg: 20, reps: null }),
    ]);
    // Start fills in the weight, so a skipped exercise has one too.
    await completed("2026-12-08", [newSet(squat, { weightKg: 20, reps: null })]);
    expect((await me.getProgression(squat)).map((p) => [p.date, p.weightKg])).toEqual([
      ["2026-12-01", 14],
    ]);
  });

  it("refuses a bad limit and another user's exercise", async () => {
    await expect(me.getProgression(six[0].id, 0)).rejects.toThrow(ValidationError);
    await expect(me.getProgression(six[0].id, 51)).rejects.toThrow(ValidationError);
    await expect(other.getProgression(six[0].id)).rejects.toThrow(NotFoundError);
  });
});

describe("other users", () => {
  it("never reads, changes, completes or deletes another user's workout", async () => {
    const mine = await me.createWorkout(newWorkout({ sets: [newSet(six[0].id)] }));
    expect(await other.getWorkouts()).toEqual([]);
    expect(await other.getWorkout(mine.id)).toBeUndefined();
    await expect(other.updateWorkout(mine.id, { notes: "x" })).rejects.toThrow(NotFoundError);
    await expect(other.completeWorkout(mine.id)).rejects.toThrow(NotFoundError);
    await expect(other.deleteWorkout(mine.id)).rejects.toThrow(NotFoundError);
    await expect(other.templateFrom(mine.id)).rejects.toThrow(NotFoundError);
    expect((await other.listWorkoutChanges("2026-01-01T00:00:00Z")).items).toEqual([]);
    expect(await me.getWorkout(mine.id)).toEqual(mine);
  });
});
