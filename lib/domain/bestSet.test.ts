import { describe, expect, it } from "vitest";
import { isBetterSet } from "@/lib/domain/bestSet";

const set = (weightKg: number | null, reps: number | null) => ({ weightKg, reps });

describe("isBetterSet", () => {
  it("prefers the heavier set, also with fewer reps", () => {
    expect(isBetterSet(set(20, 5), set(14, 12))).toBe(true);
    expect(isBetterSet(set(14, 12), set(20, 5))).toBe(false);
  });

  it("compares the reps at equal weight and without weight", () => {
    expect(isBetterSet(set(14, 12), set(14, 10))).toBe(true);
    expect(isBetterSet(set(null, 15), set(null, 12))).toBe(true);
    expect(isBetterSet(set(14, 12), set(14, 12))).toBe(false);
  });
});
