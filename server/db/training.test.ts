import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { exercises, workoutSets, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb, createTestUser } from "@/server/test/db";

/**
 * The training tables of #432 against real Postgres (PGlite + our migrations): the constraints
 * that protect the data even if a service gets it wrong.
 */
let db: Database;
let close: () => Promise<void>;
let userId: string;
let exerciseId: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  userId = await createTestUser(db);
  exerciseId = randomUUID();
  await db.insert(exercises).values({ id: exerciseId, userId, name: "Goblet squat" });
});

async function insertWorkout(values: Partial<typeof workouts.$inferInsert> = {}) {
  const id = randomUUID();
  await db
    .insert(workouts)
    .values({ id, userId, date: "2026-12-10", format: "circuit", ...values });
  return id;
}

const set = (workoutId: string, values: Partial<typeof workoutSets.$inferInsert> = {}) => ({
  id: randomUUID(),
  workoutId,
  exerciseId,
  round: 1,
  position: 0,
  ...values,
});

/** Postgres error from a rejected Drizzle query: the constraint name is in the cause. */
async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return String((error as { cause?: unknown }).cause ?? error);
  }
  throw new Error("expected the query to fail");
}

describe("training tables", () => {
  it("round-trips a circuit set with reps, decimal weight and duration", async () => {
    const workoutId = await insertWorkout({ workS: 40, restS: 20, rounds: 3 });
    await db.insert(workoutSets).values(set(workoutId, { reps: 16, weightKg: 8.5, durationS: 40 }));
    const [row] = await db.select().from(workoutSets).where(eq(workoutSets.workoutId, workoutId));
    expect(row).toMatchObject({ round: 1, position: 0, reps: 16, weightKg: 8.5, durationS: 40 });
  });

  it("starts as a draft and needs a completion time exactly when completed", async () => {
    const draft = await insertWorkout();
    const [row] = await db.select().from(workouts).where(eq(workouts.id, draft));
    expect(row.status).toBe("draft");
    expect(await rejection(insertWorkout({ status: "completed" }))).toContain(
      "workouts_completed_has_time",
    );
    expect(await rejection(insertWorkout({ completedAt: new Date() }))).toContain(
      "workouts_completed_has_time",
    );
    await expect(
      insertWorkout({ status: "completed", completedAt: new Date() }),
    ).resolves.toBeDefined();
  });

  it("refuses two sets in the same round and position", async () => {
    const workoutId = await insertWorkout();
    await db.insert(workoutSets).values(set(workoutId));
    expect(await rejection(db.insert(workoutSets).values(set(workoutId)))).toContain(
      "workout_sets_slot_uq",
    );
  });

  it("refuses round 0, negative reps and negative weight", async () => {
    const workoutId = await insertWorkout();
    for (const bad of [{ round: 0 }, { reps: -1 }, { weightKg: -2.5 }, { position: -1 }]) {
      expect(await rejection(db.insert(workoutSets).values(set(workoutId, bad)))).toContain(
        "workout_sets_numbers_valid",
      );
    }
  });

  it("refuses zero work seconds or zero rounds", async () => {
    expect(await rejection(insertWorkout({ workS: 0 }))).toContain("workouts_numbers_positive");
    expect(await rejection(insertWorkout({ rounds: 0 }))).toContain("workouts_numbers_positive");
  });

  it("deleting a workout deletes its sets, but not the exercise", async () => {
    const workoutId = await insertWorkout();
    await db.insert(workoutSets).values(set(workoutId));
    await db.delete(workouts).where(eq(workouts.id, workoutId));
    expect(await db.select().from(workoutSets).where(eq(workoutSets.workoutId, workoutId))).toEqual(
      [],
    );
    expect(await db.select().from(exercises).where(eq(exercises.id, exerciseId))).toHaveLength(1);
  });

  it("deleting the account removes exercises, workouts and sets in one go", async () => {
    const workoutId = await insertWorkout();
    await db.insert(workoutSets).values(set(workoutId));
    await db.execute(sql`delete from neon_auth."user" where id = ${userId}`);
    expect(await db.select().from(workouts).where(eq(workouts.userId, userId))).toEqual([]);
    expect(await db.select().from(exercises).where(eq(exercises.userId, userId))).toEqual([]);
    expect(await db.select().from(workoutSets).where(eq(workoutSets.workoutId, workoutId))).toEqual(
      [],
    );
  });
});
