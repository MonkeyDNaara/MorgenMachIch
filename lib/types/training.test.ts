import { describe, expect, it } from "vitest";
import {
  DISTANCE_M_MAX,
  DURATION_MIN_MAX,
  NewExerciseSchema,
  REPS_MAX,
  SET_POSITION_MAX,
  SET_ROUND_MAX,
  REST_S_MAX,
  ROUNDS_MAX,
  SET_DURATION_S_MAX,
  WORK_S_MAX,
  WORKOUT_SETS_MAX,
  WorkoutSchema,
  WorkoutSetSchema,
  type Workout,
} from "@/lib/types/training";

const set = {
  exerciseId: "e1",
  round: 1,
  position: 0,
  reps: 16,
  weightKg: 14,
  durationS: 40,
  distanceM: null,
};

const workout: Workout = {
  id: "w1",
  date: "2026-12-10",
  title: "Circuit 40/20",
  format: "circuit",
  status: "draft",
  isWarmup: false,
  workS: 40,
  restS: 20,
  rounds: 3,
  durationMin: null,
  notes: null,
  completedAt: null,
  createdAt: "2026-12-10T08:00:00.000Z",
  updatedAt: "2026-12-10T08:00:00.000Z",
  sets: [set, { ...set, position: 1 }],
};

describe("training schemas", () => {
  it("accepts a draft circuit and a completed one with a completion time", () => {
    expect(WorkoutSchema.safeParse(workout).success).toBe(true);
    const completed = { ...workout, status: "completed", completedAt: "2026-12-10T08:30:00.000Z" };
    expect(WorkoutSchema.safeParse(completed).success).toBe(true);
  });

  it("refuses completed without a time and a draft with one", () => {
    expect(WorkoutSchema.safeParse({ ...workout, status: "completed" }).success).toBe(false);
    expect(
      WorkoutSchema.safeParse({ ...workout, completedAt: "2026-12-10T08:30:00.000Z" }).success,
    ).toBe(false);
  });

  it("refuses two sets in the same round and position", () => {
    const result = WorkoutSchema.safeParse({ ...workout, sets: [set, set] });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["sets"]);
  });

  it("refuses a date that is not a local day", () => {
    expect(WorkoutSchema.safeParse({ ...workout, date: "2026-12-10T08:00:00Z" }).success).toBe(
      false,
    );
  });

  it("refuses notes over 2000 characters", () => {
    expect(WorkoutSchema.safeParse({ ...workout, notes: "x".repeat(2001) }).success).toBe(false);
  });

  it("accepts weights with up to two decimals only", () => {
    expect(WorkoutSetSchema.safeParse({ ...set, weightKg: 8.5 }).success).toBe(true);
    expect(WorkoutSetSchema.safeParse({ ...set, weightKg: 19.55 }).success).toBe(true);
    expect(WorkoutSetSchema.safeParse({ ...set, weightKg: 8.555 }).success).toBe(false);
    expect(WorkoutSetSchema.safeParse({ ...set, weightKg: 1000 }).success).toBe(false);
  });

  it("refuses round 0 and negative reps", () => {
    expect(WorkoutSetSchema.safeParse({ ...set, round: 0 }).success).toBe(false);
    expect(WorkoutSetSchema.safeParse({ ...set, reps: -1 }).success).toBe(false);
  });

  it("trims exercise names and defaults the kind", () => {
    expect(NewExerciseSchema.parse({ name: "  Row " })).toEqual({ name: "Row", kind: "strength" });
    expect(NewExerciseSchema.safeParse({ name: " " }).success).toBe(false);
  });
});

describe("value bounds (#532)", () => {
  it("accepts each workout field at its limit and refuses it one above", () => {
    const fields: [keyof Workout, number][] = [
      ["workS", WORK_S_MAX],
      ["restS", REST_S_MAX],
      ["rounds", ROUNDS_MAX],
      ["durationMin", DURATION_MIN_MAX],
    ];
    for (const [field, max] of fields) {
      expect(WorkoutSchema.safeParse({ ...workout, [field]: max }).success, field).toBe(true);
      const over = WorkoutSchema.safeParse({ ...workout, [field]: max + 1 });
      expect(over.success, field).toBe(false);
      expect(over.error?.issues[0].path, field).toEqual([field]);
    }
  });

  it("accepts each set field at its limit and refuses it one above", () => {
    const fields: [keyof typeof set, number][] = [
      ["reps", REPS_MAX],
      ["durationS", SET_DURATION_S_MAX],
      ["distanceM", DISTANCE_M_MAX],
      ["round", SET_ROUND_MAX],
      ["position", SET_POSITION_MAX],
    ];
    for (const [field, max] of fields) {
      expect(WorkoutSetSchema.safeParse({ ...set, [field]: max }).success, field).toBe(true);
      expect(WorkoutSetSchema.safeParse({ ...set, [field]: max + 1 }).success, field).toBe(false);
    }
    expect(WorkoutSetSchema.safeParse({ ...set, reps: 3_000_000_000 }).success).toBe(false);
  });

  it("accepts days from 2000 to 2100 only (#597)", () => {
    const ok = (date: string) => WorkoutSchema.safeParse({ ...workout, date }).success;
    expect(ok("2000-01-01")).toBe(true);
    expect(ok("2100-12-31")).toBe(true);
    for (const date of ["0000-01-01", "1999-12-31", "2101-01-01"])
      expect(ok(date), date).toBe(false);
  });

  it("allows at most WORKOUT_SETS_MAX sets", () => {
    const sets = (n: number) => Array.from({ length: n }, (_, i) => ({ ...set, round: i + 1 }));
    expect(WorkoutSchema.safeParse({ ...workout, sets: sets(WORKOUT_SETS_MAX) }).success).toBe(
      true,
    );
    expect(WorkoutSchema.safeParse({ ...workout, sets: sets(WORKOUT_SETS_MAX + 1) }).success).toBe(
      false,
    );
  });
});
