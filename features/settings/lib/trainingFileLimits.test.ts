import { describe, expect, it } from "vitest";
import { trainingFileExcess } from "@/features/settings/lib/trainingFileLimits";

const file = (counts: { workouts?: number; trainings?: number; exercises?: number }, pad = "") => {
  const rows = (n = 0) => Array.from({ length: n }, () => ({}));
  return JSON.stringify({
    pad,
    data: {
      workouts: rows(counts.workouts),
      trainings: rows(counts.trainings),
      exercises: rows(counts.exercises),
    },
  });
};

describe("trainingFileExcess (#636)", () => {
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
});
