// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ExerciseChart from "@/features/stats/components/ExerciseChart";
import { localDate } from "@/lib/test/factories";

/** Gives the chart a width; jsdom measures nothing. */
class FixedResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() {
    const entry = { contentRect: { width: 600 } } as ResizeObserverEntry;
    this.callback([entry], this as unknown as ResizeObserver);
  }
  unobserve() {}
  disconnect() {}
}

beforeEach(() => vi.stubGlobal("ResizeObserver", FixedResizeObserver));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** One point per value, named "p0", "p1", …, a day apart unless `dayOf` says otherwise. */
function show(values: (number | null)[], dayOf = (index: number) => index + 1) {
  render(
    <ExerciseChart
      points={values.map((_, i) => ({
        key: String(i),
        date: localDate(2026, 12, dayOf(i)),
        description: `p${i}`,
      }))}
      lines={[{ values, formatTick: (value) => `${value} kg`, minStep: 0.5 }]}
      label="Chart"
    />,
  );
  return screen.getByRole("list", { name: "Chart" });
}

/** How many points each drawn piece of the line has. */
const pieces = (chart: HTMLElement) =>
  [...chart.querySelectorAll("path")].map(
    (path) => (path.getAttribute("d") ?? "").match(/[ML]/g)?.length ?? 0,
  );

describe("ExerciseChart with missing values (#600)", () => {
  it.each([
    ["no gap", [40, 41, 42], [3]],
    ["0 as a value", [0, 5], [2]],
    ["a gap in the middle", [40, 41, null, 42, 43], [2, 2]],
    ["a gap at the start", [null, 40, 42], [2]],
    ["a gap at the end", [40, 42, null], [2]],
    ["a single point between two gaps", [40, 41, null, 42, null, 43, 44], [2, 1, 2]],
  ])("draws the line with %s", (_, values, expected) => {
    expect(pieces(show(values))).toEqual(expected);
  });

  it("keeps the pieces apart when all sessions are on the same day", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(pieces(show([40, null, 42], () => 8))).toEqual([1, 1]);
    // React reports pieces with the same key here.
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("calculates the axis only from entered values", () => {
    const labels = [...show([null, 40, 42]).querySelectorAll("text")].map((t) => t.textContent);
    expect(labels).toContain("40 kg");
    expect(labels).not.toContain("0 kg");
  });

  it("puts a session without a value on the date axis, where the pointer finds it", () => {
    const chart = show([40, null, 42]);
    const [lowest, gap] = screen.getAllByRole("listitem");
    expect(gap.getAttribute("aria-label")).toBe("p1");
    // 40 is the lowest value on the axis, so both sit on the bottom line.
    expect(gap.getAttribute("cy")).toBe(lowest.getAttribute("cy"));
    fireEvent.pointerMove(chart, { clientX: Number(gap.getAttribute("cx")) + 3 });
    expect(screen.getByText("p1")).toBeTruthy();
  });
});
