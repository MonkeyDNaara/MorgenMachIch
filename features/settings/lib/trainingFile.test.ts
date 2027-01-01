import { describe, expect, it } from "vitest";
import { trainingFileNotes } from "@/features/settings/lib/trainingFile";

const trainingFileExcess = (text: string) => trainingFileNotes(text).excess;

const NONE = { workouts: 0, trainings: 0, exercises: 0 };
const file = (
  counts: { workouts?: number; trainings?: number; exercises?: number },
  pad = "",
  skipped = NONE,
) => {
  const rows = (n = 0) => Array.from({ length: n }, () => ({}));
  return JSON.stringify({
    app: "morgenmachich-training",
    version: 1,
    skipped,
    pad,
    data: {
      workouts: rows(counts.workouts),
      trainings: rows(counts.trainings),
      exercises: rows(counts.exercises),
    },
  });
};

describe("trainingFileNotes (#636)", () => {
  it("accepts a file exactly at the limits", () => {
    expect(trainingFileExcess(file({ workouts: 5000, trainings: 500, exercises: 500 }))).toEqual(
      [],
    );
  });

  it("names everything above a limit", () => {
    const reasons = trainingFileExcess(file({ workouts: 5001, trainings: 501, exercises: 501 }));
    expect(reasons).toHaveLength(3);
    expect(reasons[0]).toMatch(/^5.?001 sessions \(at most 5.?000\)$/);
    expect(reasons.slice(1)).toEqual([
      "501 trainings (at most 500)",
      "501 exercises (at most 500)",
    ]);
  });

  it("measures bytes, not characters", () => {
    // 3 million characters, 6 MB as UTF-8.
    expect(trainingFileExcess(file({}, "ü".repeat(3_000_000)))).toEqual(["more than 5 MB"]);
    expect(trainingFileExcess(file({}, "u".repeat(3_000_000)))).toEqual([]);
  });

  it("names what the server left out", () => {
    const notes = (skipped: typeof NONE) => trainingFileNotes(file({}, "", skipped)).missing;
    expect(notes(NONE)).toEqual([]);
    expect(notes({ workouts: 1, trainings: 0, exercises: 2 })).toEqual([
      "1 session",
      "2 exercises",
    ]);
  });

  it("refuses anything that isn't a training file", () => {
    const good = file({});
    expect(() => trainingFileNotes(good)).not.toThrow();
    for (const bad of [
      "{",
      "{}",
      good.replace("morgenmachich-training", "morgenmachich"),
      good.replace('"version":1', '"version":"1"'),
      good.replace('"workouts":[]', '"workouts":{}'),
    ]) {
      expect(() => trainingFileNotes(bad)).toThrow();
    }
  });
});
