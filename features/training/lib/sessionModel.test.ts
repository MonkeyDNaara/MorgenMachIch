import { DURATION_MIN_MAX } from "@/lib/types/training";
import { describe, expect, it } from "vitest";
import type { Workout, WorkoutSet } from "@/lib/types/training";
import {
  addExercise,
  lastValues,
  lineupOf,
  minutesSince,
  sessionMinutes,
  moveExercise,
  removeExercise,
  roundCount,
  setAt,
  toPatch,
  totals,
  withReps,
  withRounds,
  withWeight,
} from "@/features/training/lib/sessionModel";

const set = (
  exerciseId: string,
  round: number,
  position: number,
  extra: Partial<WorkoutSet> = {},
): WorkoutSet => ({
  exerciseId,
  round,
  position,
  reps: null,
  weightKg: null,
  durationS: null,
  distanceM: null,
  ...extra,
});

function workout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "w",
    date: "2026-12-10",
    title: "Circuit 40/20",
    format: "circuit",
    status: "draft",
    isWarmup: false,
    workS: 40,
    restS: 20,
    rounds: 2,
    durationMin: null,
    notes: null,
    completedAt: null,
    createdAt: "2026-12-10T08:00:00.000Z",
    updatedAt: "2026-12-10T08:00:00.000Z",
    sets: [],
    ...overrides,
  };
}

describe("session model (#433)", () => {
  it("adds an exercise to every round, with an empty set each", () => {
    const one = addExercise(workout(), "squat");
    const two = addExercise(one, "row");
    expect(lineupOf(two)).toEqual(["squat", "row"]);
    expect(two.sets.map((s) => `${s.round}:${s.position}:${s.exerciseId}`)).toEqual([
      "1:0:squat",
      "1:1:row",
      "2:0:squat",
      "2:1:row",
    ]);
    expect(addExercise(two, "squat")).toBe(two);
  });

  it("enters reps for one round only", () => {
    const w = withReps(addExercise(workout(), "squat"), 2, 0, 15);
    expect(setAt(w, 1, 0)?.reps).toBeNull();
    expect(setAt(w, 2, 0)?.reps).toBe(15);
    expect(totals(w)).toEqual({ sets: 1, reps: 15 });
  });

  it("a weight change carries into later rounds that had the old weight, not earlier ones", () => {
    let w = addExercise(workout({ rounds: 3 }), "squat");
    w = withWeight(w, 1, 0, 14);
    expect([1, 2, 3].map((r) => setAt(w, r, 0)?.weightKg)).toEqual([14, 14, 14]);
    w = withWeight(w, 2, 0, 16);
    expect([1, 2, 3].map((r) => setAt(w, r, 0)?.weightKg)).toEqual([14, 16, 16]);
  });

  it("removes and reorders an exercise in every round", () => {
    let w = ["a", "b", "c"].reduce((acc, id) => addExercise(acc, id), workout());
    w = moveExercise(w, 2, -1);
    expect(lineupOf(w)).toEqual(["a", "c", "b"]);
    expect(moveExercise(w, 0, -1)).toBe(w);
    w = removeExercise(w, 0);
    expect(lineupOf(w)).toEqual(["c", "b"]);
    expect(w.sets.every((s) => s.position < 2)).toBe(true);
    expect(w.sets).toHaveLength(4);
  });

  it("more rounds start empty with the last weight; fewer drop the extra rounds", () => {
    let w = withWeight(addExercise(workout(), "squat"), 1, 0, 14);
    w = withReps(w, 2, 0, 12);
    const more = withRounds(w, 4);
    expect(roundCount(more)).toBe(4);
    expect(setAt(more, 4, 0)).toMatchObject({ reps: null, weightKg: 14 });
    expect(setAt(more, 2, 0)?.reps).toBe(12);
    const fewer = withRounds(more, 1);
    expect(fewer.sets).toHaveLength(1);
    expect(withRounds(w, 0).rounds).toBe(1);
    // As many as the server accepts (#573): 100 rounds, 500 sets.
    expect(withRounds(w, 101).rounds).toBe(100);
    const ten = workout({ sets: Array.from({ length: 10 }, (_, i) => set(`e${i}`, 1, i)) });
    expect(withRounds(ten, 100).sets).toHaveLength(500);
    const six = workout({ sets: Array.from({ length: 6 }, (_, i) => set(`e${i}`, 1, i)) });
    expect(withRounds(six, 100).rounds).toBe(83);
    // The limit also holds for an exercise that is added to it.
    const full = withRounds(ten, 50);
    expect(addExercise(full, "new")).toBe(full);
    expect(lineupOf(addExercise(withRounds(ten, 45), "new"))).toHaveLength(11);
  });

  it("the lineup survives from the saved sets (a reload)", () => {
    const saved = workout({ rounds: 1, sets: [set("row", 1, 1), set("squat", 1, 0)] });
    expect(lineupOf(saved)).toEqual(["squat", "row"]);
    expect(roundCount(workout({ rounds: null }))).toBe(1);
    expect(roundCount(workout({ rounds: 1, sets: [set("a", 3, 0)] }))).toBe(3);
  });

  it("the patch carries every edited field and nothing of the server's", () => {
    expect(Object.keys(toPatch(workout())).sort()).toEqual(
      ["durationMin", "format", "notes", "restS", "rounds", "sets", "title", "workS"].sort(),
    );
  });

  it("last values come from the newest completed workout with the exercise", () => {
    const newer = workout({
      id: "n",
      status: "completed",
      completedAt: "x",
      sets: [
        set("squat", 1, 0, { reps: 16, weightKg: 14 }),
        set("squat", 2, 0, { reps: 15, weightKg: 16 }),
      ],
    });
    const older = workout({
      id: "o",
      status: "completed",
      completedAt: "x",
      sets: [set("squat", 1, 0, { reps: 10 }), set("row", 1, 1, { reps: 8, weightKg: 12 })],
    });
    const draft = workout({ id: "d", sets: [set("squat", 1, 0, { reps: 99 })] });
    const values = lastValues([draft, newer, older], "current");
    expect(values.get("squat")).toEqual({
      reps: new Map([
        [1, 16],
        [2, 15],
      ]),
      weightKg: 16,
    });
    expect(values.get("row")).toEqual({ reps: new Map([[1, 8]]), weightKg: 12 });
    expect(lastValues([newer], "n").size).toBe(0);
  });

  it("last values skip a newer warm-up (#616)", () => {
    const done = { status: "completed", completedAt: "x" } as const;
    const warmup = workout({
      ...done,
      id: "wu",
      isWarmup: true,
      sets: [set("squat", 1, 0, { reps: 0, weightKg: 4 }), set("lunge", 1, 1, { reps: 5 })],
    });
    const normal = workout({
      ...done,
      id: "n",
      sets: [set("squat", 1, 0, { reps: 12, weightKg: 14 })],
    });
    const values = lastValues([warmup, normal], "current");
    expect(values.get("squat")).toEqual({ reps: new Map([[1, 12]]), weightKg: 14 });
    expect(values.has("lunge")).toBe(false);
  });

  it("duration is whole minutes since the start, at least 1", () => {
    const start = "2026-12-10T08:00:00.000Z";
    expect(minutesSince(start, new Date("2026-12-10T08:29:20.000Z"))).toBe(29);
    expect(minutesSince(start, new Date("2026-12-10T08:00:05.000Z"))).toBe(1);
  });
});

describe("sessionMinutes (#532)", () => {
  it("caps the duration of a draft started long ago", () => {
    const now = new Date("2026-12-11T08:00:00.000Z");
    expect(sessionMinutes("2026-12-11T07:15:00.000Z", now)).toBe(45);
    expect(sessionMinutes("2026-12-10T08:00:00.000Z", now)).toBe(DURATION_MIN_MAX);
  });
});
