import { describe, expect, it } from "vitest";
import {
  NewExerciseSchema,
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
