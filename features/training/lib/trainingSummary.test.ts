import { describe, expect, it } from "vitest";
import type { Workout } from "@/lib/types/training";
import {
  exerciseCount,
  formatDay,
  lastCompleted,
  localDay,
  recentSummary,
  repeatSummary,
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

  it("finds the latest completed workout and skips drafts", () => {
    const draft = workout({ id: "d", status: "draft", completedAt: null, date: "2026-12-10" });
    const done = workout({ id: "c" });
    expect(lastCompleted([draft, done])?.id).toBe("c");
    expect(lastCompleted([draft])).toBeUndefined();
  });

  it("summarises the repeat card like the mockup", () => {
    expect(exerciseCount(workout())).toBe(6);
    expect(repeatSummary(workout())).toBe(
      "Tue 08 Dec · 6 exercises · 3 rounds · 40 s work / 20 s rest",
    );
    expect(repeatSummary(workout({ rounds: null, workS: null, sets: [set("a", 1, 0)] }))).toBe(
      "Tue 08 Dec · 1 exercise",
    );
  });

  it("summarises a recent row; a draft says when it started", () => {
    expect(recentSummary(workout())).toBe("Tue 08 Dec · 29 min · 18 sets");
    expect(recentSummary(workout({ durationMin: null }))).toBe("Tue 08 Dec · 18 sets");
    expect(recentSummary(workout({ status: "draft", completedAt: null, date: "2026-11-30" }))).toBe(
      "Draft · started Mon 30 Nov",
    );
  });

  it("falls back to the format's name for an untitled workout", () => {
    expect(workoutTitle(workout({ title: null, format: "emom" }))).toBe("EMOM");
  });
});
