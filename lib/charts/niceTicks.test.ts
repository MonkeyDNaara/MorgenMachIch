import { describe, expect, it } from "vitest";
import { alignTicks, niceTicks } from "@/lib/charts/niceTicks";

describe("niceTicks", () => {
  it("covers the values with few round steps", () => {
    expect(niceTicks(6, 10)).toEqual([6, 8, 10]);
    expect(niceTicks(7, 15)).toEqual([5, 10, 15]);
    expect(niceTicks(14.5, 19.5)).toEqual([14, 16, 18, 20]);
    expect(niceTicks(0, 940)).toEqual([0, 500, 1000]);
  });

  it("allows half steps when asked for", () => {
    expect(niceTicks(14, 15, 0.5)).toEqual([14, 14.5, 15]);
  });

  it("gives a flat range room on both sides, but never below 0", () => {
    expect(niceTicks(10, 10)).toEqual([9, 10, 11]);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
  });
});

describe("alignTicks", () => {
  it("gives both axes the same number of steps, extra ones at the top", () => {
    expect(alignTicks([10, 12, 14, 16], [95, 100])).toEqual([
      [10, 12, 14, 16],
      [95, 100, 105, 110],
    ]);
    expect(alignTicks([14, 14.5], [8, 10, 12])).toEqual([
      [14, 14.5, 15],
      [8, 10, 12],
    ]);
  });
});
