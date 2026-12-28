import { describe, expect, it } from "vitest";
import type { Workout } from "@/lib/types/training";
import { ROW, SQUAT, session } from "@/features/training/test/fakeApi";
import {
  changeText,
  formatAmount,
  progressPoints,
  trainingOptions,
  type ProgressView,
} from "@/features/dashboard/lib/trainingProgress";

const ALL: ProgressView = { kind: "all" };
const SQUATS: ProgressView = { kind: "exercise", id: SQUAT.id };

/** One session with the squat: a round per entry, `[kg, reps]`. */
function squats(id: string, date: string, sets: [number | null, number | null][]): Workout {
  const base = session(id, date);
  return {
    ...base,
    sets: sets.map(([weightKg, reps], i) => ({ ...base.sets[0], round: i + 1, weightKg, reps })),
  };
}
const values = (sessions: Workout[], view: ProgressView) =>
  progressPoints(sessions, view).map((point) => [point.weightKg, point.reps]);

describe("progressPoints", () => {
  it("adds up reps and reps × weight of a session; sets without weight add only reps", () => {
    // Squat 12 + 11 with 14.5 kg and a skipped round, row 3 × 10 without weight.
    expect(values([session("a", "2026-12-15")], ALL)).toEqual([[333.5, 53]]);
  });

  it("averages an exercise over the rounds that were done", () => {
    const sets: [number, number | null][] = [
      [10, 12],
      [12, 9],
      [20, null],
    ];
    expect(values([squats("a", "2026-12-15", sets)], SQUATS)).toEqual([[11, 10.5]]);
    expect(values([session("a", "2026-12-15")], { kind: "exercise", id: ROW.id })).toEqual([
      [null, 10],
    ]);
  });

  it("averages the weight only over rounds with a weight; 0 kg is one (#600)", () => {
    const mixed: [number | null, number][] = [
      [40, 8],
      [null, 10],
    ];
    const zero: [number | null, number][] = [
      [0, 10],
      [5, 10],
      [null, 10],
    ];
    const sessions = [squats("a", "2026-12-08", mixed), squats("b", "2026-12-15", zero)];
    expect(values(sessions, SQUATS)).toEqual([
      [40, 9],
      [2.5, 10],
    ]);
    // The totals stay as they were.
    expect(values(sessions, ALL)).toEqual([
      [320, 18],
      [50, 30],
    ]);
  });

  it("leaves out sessions without reps and other trainings", () => {
    const push = { ...session("b", "2026-12-16"), title: " push " };
    const skipped = squats("c", "2026-12-17", [[20, null]]);
    const sessions = [session("a", "2026-12-15"), push, skipped];
    const ids = (view: ProgressView) => progressPoints(sessions, view).map((p) => p.session.id);
    expect(ids(ALL)).toEqual(["a", "b"]);
    expect(ids({ kind: "training", key: "push" })).toEqual(["b"]);
    expect(ids(SQUATS)).toEqual(["a", "b"]);
  });

  it("goes up after a heavier set", () => {
    const sessions = [squats("a", "2026-12-08", [[10, 10]]), squats("b", "2026-12-15", [[12, 10]])];
    expect(values(sessions, ALL)).toEqual([
      [100, 10],
      [120, 10],
    ]);
  });
});

describe("trainingOptions", () => {
  it("lists each training once, the most recent one first", () => {
    const sessions = [
      { ...session("a", "2026-12-01"), title: "Push" },
      { ...session("b", "2026-12-08"), title: null },
      { ...session("c", "2026-12-10"), title: "Legs" },
      { ...session("d", "2026-12-15"), title: "push" },
    ];
    expect(trainingOptions(sessions)).toEqual([
      { key: "push", name: "push" },
      { key: "legs", name: "Legs" },
      { key: "circuit", name: "Circuit" },
    ]);
  });
});

describe("formatAmount and changeText", () => {
  it("rounds totals to whole numbers and averages to one decimal", () => {
    expect(formatAmount(1240.4, ALL)).toBe("1240");
    expect(formatAmount(10.6667, SQUATS)).toBe("10,7");
  });

  it("names the change between the shown values", () => {
    expect(changeText([10, 14.5], SQUATS, " kg")).toBe("+4,5 kg");
    expect(changeText([110, 98], ALL)).toBe("−12");
    expect(changeText([12, 10, 12], ALL)).toBe("No change");
    expect(changeText([12], ALL)).toBe("No change");
  });
});
