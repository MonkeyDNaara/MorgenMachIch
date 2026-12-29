// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Workout } from "@/lib/types/training";
import TrainingStatsView from "@/features/stats/components/TrainingStatsView";
import { ROW, SQUAT, answer, fakeApi, session } from "@/features/training/test/fakeApi";
import { localDate } from "@/lib/test/factories";

/** Gives the charts a width; jsdom measures nothing. */
class FixedResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() {
    const entry = { contentRect: { width: 600 } } as ResizeObserverEntry;
    this.callback([entry], this as unknown as ResizeObserver);
  }
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(localDate(2026, 12, 23, 12));
  vi.stubGlobal("ResizeObserver", FixedResizeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A session in which the squat was done once with `kg` × `reps`. */
function squat(id: string, date: string, weightKg: number | null, reps: number | null): Workout {
  const base = session(id, date);
  return { ...base, sets: [{ ...base.sets[0], weightKg, reps }] };
}

const show = (sessions: Workout[]) =>
  render(<TrainingStatsView fetchImpl={fakeApi({ sessions })} />);
const section = (name: string) =>
  screen.getByRole("heading", { name }).closest("section") as HTMLElement;
const rows = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    );

describe("TrainingStatsView (#574)", () => {
  it("adds up the finished sessions of the period", async () => {
    show([session("b", "2026-12-22"), session("a", "2026-12-15")]);
    await screen.findByText("Sessions per week");
    expect(section("Sessions per week").textContent).toContain("2sessions1.0 per week");
    expect(section("Duration").textContent).toContain("58 min29 min per session");
    expect(section("Sets").textContent).toContain("105.0 per session");
    expect(section("Reps").textContent).toContain("10653 per session");
    expect(
      await within(section("Reps")).findByRole("listitem", { name: "53 reps · 21–27 Dec" }),
    ).toBeTruthy();
  });

  it("shows 10 kg and later 12 kg in the order of their dates, without the skipped session", async () => {
    show([
      squat("c", "2026-12-22", 20, null),
      squat("b", "2026-12-15", 12, 8),
      squat("a", "2026-12-08", 10, 12),
    ]);
    const chart = await screen.findByRole("list", {
      name: "Goblet squat, best set of each session",
    });
    const points = within(chart).getAllByRole("listitem");
    expect(points.map((point) => point.getAttribute("aria-label"))).toEqual([
      "10 kg × 12 · Tue 08 Dec",
      "12 kg × 8 · Tue 15 Dec",
    ]);
    expect(screen.getByText("+2 kg since 8 Dec")).toBeTruthy();
    expect(rows()).toEqual([
      ["15 Dec", "12 kg", "8", "Legs"],
      ["8 Dec", "10 kg", "12", "Legs"],
    ]);
  });

  it("counts the change from the first session with a weight (#600)", async () => {
    show([
      squat("c", "2026-12-22", 42, 8),
      squat("b", "2026-12-15", 40, 8),
      squat("a", "2026-12-08", null, 12),
    ]);
    expect(await screen.findByText("+2 kg since 15 Dec")).toBeTruthy();
    expect(rows().at(-1)).toEqual(["8 Dec", "–", "12", "Legs"]);
  });

  it("shows the last entered weight when the newest session has none (#600)", async () => {
    show([
      squat("c", "2026-12-22", null, 12),
      squat("b", "2026-12-15", 42, 8),
      squat("a", "2026-12-08", 40, 8),
    ]);
    expect(await screen.findByText("+2 kg since 8 Dec")).toBeTruthy();
    expect(section("Exercise progress").textContent).toContain("42 kg× 8 reps");
    expect(rows()[0]).toEqual(["22 Dec", "–", "12", "Legs"]);
  });

  it("names the only session with a weight (#600)", async () => {
    show([squat("b", "2026-12-22", null, 12), squat("a", "2026-12-15", 40, 8)]);
    expect(await screen.findByText("Only session with weight: 15 Dec")).toBeTruthy();
  });

  it("treats an entered 0 kg as a value (#600)", async () => {
    show([squat("b", "2026-12-22", 5, 8), squat("a", "2026-12-15", 0, 12)]);
    expect(await screen.findByText("+5 kg since 15 Dec")).toBeTruthy();
    expect(await screen.findByRole("listitem", { name: "0 kg × 12 · Tue 15 Dec" })).toBeTruthy();
  });

  it("reads a session in the gap with the arrow keys (#600)", async () => {
    show([
      squat("c", "2026-12-22", 42, 8),
      squat("b", "2026-12-15", null, 12),
      squat("a", "2026-12-08", 40, 8),
    ]);
    (await screen.findByRole("listitem", { name: /^42 kg/ })).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "No weight · 12 reps · Tue 15 Dec",
    );
  });

  it("switches the exercise; without weight the reps are the progress", async () => {
    show([session("a", "2026-12-15")]);
    const select = await screen.findByRole("combobox", { name: "Exercise progress" });
    expect((select as HTMLSelectElement).value).toBe(SQUAT.id);
    await userEvent.selectOptions(select, ROW.id);
    expect(rows()).toEqual([["15 Dec", "10", "Legs"]]);
    expect(screen.getByText("Only session: 15 Dec")).toBeTruthy();
  });

  it("the period also applies to the exercise, 'Show all time' widens it", async () => {
    show([squat("b", "2026-12-15", 12, null), squat("a", "2026-06-02", 10, 12)]);
    await screen.findByText("Not trained in this period.");
    expect(section("Sessions per week").textContent).toContain("1session");
    await userEvent.click(screen.getByRole("button", { name: "Show all time" }));
    expect(screen.getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
    expect(section("Sessions per week").textContent).toContain("2sessions");
    expect(rows()).toEqual([["2 Jun", "10 kg", "12", "Legs"]]);
  });

  it("lists five values until 'Show all'", async () => {
    show([1, 2, 3, 4, 5, 6, 7].map((day) => squat(`s${day}`, `2026-12-0${day}`, 10, day)));
    await userEvent.click(await screen.findByRole("button", { name: "Show all 7" }));
    expect(rows()).toHaveLength(7);
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(rows()).toHaveLength(5);
  });

  it("reads the points with the arrow keys", async () => {
    show([squat("b", "2026-12-15", 12, 8), squat("a", "2026-12-08", 10, 12)]);
    const newest = await screen.findByRole("listitem", { name: /^12 kg/ });
    newest.focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("10 kg × 12 · Tue 08 Dec");
  });

  it("counts only the minutes of a warm-up (#616)", async () => {
    const warmup = { ...squat("w", "2026-12-22", 40, 30), isWarmup: true, durationMin: 9 };
    show([warmup, session("a", "2026-12-22")]);
    await screen.findByText("Sessions per week");
    expect(section("Sessions per week").textContent).toContain("1session1.0 per week");
    expect(section("Duration").textContent).toContain("38 min29 min per session");
    expect(section("Sets").textContent).toContain("55.0 per session");
    expect(section("Reps").textContent).toContain("5353 per session");
    expect(rows()).toEqual([["22 Dec", "14,5 kg", "12", "Legs"]]);
    expect(screen.getByText(/Warm-ups only count for the duration/)).toBeTruthy();
  });

  it("shows no error and no exercises when all sessions are warm-ups (#616)", async () => {
    show([{ ...session("w", "2026-12-22"), isWarmup: true, durationMin: 9 }]);
    await screen.findByText("Sessions per week");
    expect(section("Sessions per week").textContent).toContain("0sessions0.0 per week");
    expect(section("Duration").textContent).toContain("9 minNo average yet");
    expect(screen.queryByRole("heading", { name: "Exercise progress" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a hint instead of empty charts without a finished session", async () => {
    show([]);
    expect(await screen.findByText("No finished trainings yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to trainings" }).getAttribute("href")).toBe(
      "/training",
    );
    expect(screen.queryByText("Sessions per week")).toBeNull();
  });

  it("keeps the title while loading and offers a retry after an error", async () => {
    let fail = true;
    const api = fakeApi({
      "GET /api/v1/workouts?status=completed": () =>
        fail
          ? answer(503, { error: { code: "unavailable", message: "Try later." } })
          : answer(200, { data: [session("a", "2026-12-15")] }),
    });
    render(<TrainingStatsView fetchImpl={api} />);
    expect(screen.getByRole("status").textContent).toBe("Loading training stats…");
    expect(screen.getByRole("heading", { name: "Stats / Training" })).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("Try later.");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Sessions per week")).toBeTruthy();
  });
});
