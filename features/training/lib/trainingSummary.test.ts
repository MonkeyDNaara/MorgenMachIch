import { describe, expect, it } from "vitest";
import type { Training, Workout } from "@/lib/types/training";
import {
  formatDay,
  localDay,
  sessionExercises,
  trainingSummary,
  workoutTitle,
} from "@/features/training/lib/trainingSummary";

const set = (exerciseId: string, round: number, position: number) => ({
  exerciseId,
  round,
  position,
  reps: 10,
  weightKg: null,
  durationS: null,
  distanceM: null,
});

function workout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    date: "2026-12-08",
    title: "Circuit 40/20",
    format: "circuit",
    status: "completed",
    isWarmup: false,
    workS: 40,
    restS: 20,
    rounds: 3,
    durationMin: 29,
    notes: null,
    completedAt: "2026-12-08T18:30:00.000Z",
    createdAt: "2026-12-08T18:00:00.000Z",
    updatedAt: "2026-12-08T18:30:00.000Z",
    sets: [1, 2, 3].flatMap((round) =>
      ["a", "b", "c", "d", "e", "f"].map((id, i) => set(id, round, i)),
    ),
    ...overrides,
  };
}

describe("training summary (#510)", () => {
  it("formats a stored day without a time zone shift", () => {
    expect(formatDay("2026-12-08")).toBe("Tue 08 Dec");
    expect(formatDay("2026-11-30")).toBe("Mon 30 Nov");
  });

  it("gives today as a padded local day", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("summarises a training like the mockup", () => {
    const training: Training = {
      id: "t",
      name: "Full body",
      format: "circuit",
      workS: 40,
      restS: 20,
      rounds: 3,
      exercises: [
        { exerciseId: "a", reps: 12, weightKg: 14 },
        { exerciseId: "b", reps: null, weightKg: null },
      ],
      isWarmup: false,
      openWorkoutId: null,
      createdAt: "2026-12-08T18:00:00.000Z",
      updatedAt: "2026-12-08T18:00:00.000Z",
    };
    expect(trainingSummary(training)).toBe("2 exercises · 3 rounds · 40 s work / 20 s rest");
    expect(trainingSummary({ ...training, restS: null })).toBe(
      "2 exercises · 3 rounds · 40 s work",
    );
    // The timer has no rest in EMOM (#573).
    expect(trainingSummary({ ...training, format: "emom", workS: 60, restS: 5 })).toBe(
      "2 exercises · 3 rounds · 60 s work",
    );
    expect(
      trainingSummary({
        ...training,
        format: "sets",
        workS: null,
        rounds: null,
        exercises: training.exercises.slice(0, 1),
      }),
    ).toBe("1 exercise · Sets");
  });

  it("lists a session's reps per round and the heaviest weight, in order", () => {
    const sets = [
      { ...set("b", 2, 1), reps: null, weightKg: 8 },
      { ...set("a", 2, 0), reps: 11, weightKg: 12.5 },
      { ...set("a", 1, 0), reps: 12, weightKg: 14 },
      { ...set("b", 1, 1), reps: 9 },
      { ...set("c", 1, 3) },
    ];
    expect(sessionExercises(workout({ sets }))).toEqual([
      { exerciseId: "a", reps: [12, 11], weightKg: 14 },
      { exerciseId: "b", reps: [9, null], weightKg: 8 },
      { exerciseId: "c", reps: [10], weightKg: null },
    ]);
    expect(sessionExercises(workout({ sets: [] }))).toEqual([]);
  });

  it("falls back to the format's name for an untitled workout", () => {
    expect(workoutTitle(workout({ title: null, format: "emom" }))).toBe("EMOM");
  });
});
