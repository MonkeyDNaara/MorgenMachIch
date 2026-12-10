import { describe, expect, it } from "vitest";
import { formatWeight, parseReps, parseWeight } from "@/features/training/lib/numberInput";

describe("number input (#433)", () => {
  it("reads reps as whole numbers; empty clears", () => {
    expect(parseReps("15")).toBe(15);
    expect(parseReps(" 0 ")).toBe(0);
    expect(parseReps("")).toBeNull();
    for (const bad of ["1.5", "-1", "abc", "12345"]) expect(parseReps(bad)).toBeUndefined();
  });

  it("reads weights with a comma or a point, two decimals, up to 999.99", () => {
    expect(parseWeight("14")).toBe(14);
    expect(parseWeight("8,5")).toBe(8.5);
    expect(parseWeight("8.25")).toBe(8.25);
    expect(parseWeight("14,")).toBe(14);
    expect(parseWeight("")).toBeNull();
    for (const bad of ["8.125", "1000", "x", "-2"]) expect(parseWeight(bad)).toBeUndefined();
    expect(formatWeight(8.5)).toBe("8,5");
  });
});
