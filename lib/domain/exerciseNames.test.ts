import { describe, expect, it } from "vitest";
import { normalizeExerciseName } from "@/lib/domain/exerciseNames";

describe("normalizeExerciseName", () => {
  it("matches spellings that differ in case, spaces, hyphens or underscores", () => {
    const key = normalizeExerciseName("Push-ups");
    for (const name of ["push ups", " PUSHUPS ", "push_ups", "Push-Ups"]) {
      expect(normalizeExerciseName(name)).toBe(key);
    }
  });

  it("keeps different exercises apart", () => {
    expect(normalizeExerciseName("Goblet squat")).not.toBe(normalizeExerciseName("Squat"));
  });
});
