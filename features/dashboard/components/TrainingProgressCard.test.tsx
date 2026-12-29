// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TrainingProgressCard from "@/features/dashboard/components/TrainingProgressCard";
import { ROW, SQUAT, answer, fakeApi, session, training } from "@/features/training/test/fakeApi";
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

const show = (api: Parameters<typeof fakeApi>[0]) =>
  render(<TrainingProgressCard fetchImpl={fakeApi(api)} />);
/** Waits for the chart: it is drawn only after its width was measured, later than the dropdown. */
const pointsOf = async (chart: string) =>
  within(await screen.findByRole("list", { name: chart }))
    .getAllByRole("listitem")
    .map((point) => point.getAttribute("aria-label"));
const dropdown = () => screen.findByRole("combobox", { name: "Show progress of" });

const heavier = (id: string, date: string) => {
  const base = session(id, date);
  return {
    ...base,
    sets: base.sets.map((set) => (set.weightKg === null ? set : { ...set, weightKg: 20 })),
  };
};

describe("TrainingProgressCard (#434)", () => {
  it("shows total weight and reps of every session, the change and the last session", async () => {
    show({
      trainings: [training()],
      sessions: [heavier("b", "2026-12-21"), session("a", "2026-12-14")],
    });
    await dropdown();
    expect(await pointsOf("Total weight and total reps, by session")).toEqual([
      "334 kg · 53 reps · Legs · Mon 14 Dec",
      "460 kg · 53 reps · Legs · Mon 21 Dec",
    ]);
    expect(screen.getByText("+126 kg")).toBeTruthy();
    expect(screen.getByText("No change")).toBeTruthy();
    expect(screen.getByText("Last: Mon 21 Dec · Legs · 29 min")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start" }).getAttribute("href")).toBe("/training");
  });

  it("switches to one training and to the averages of one exercise", async () => {
    const push = { ...session("b", "2026-12-21"), title: "Push" };
    show({ trainings: [training()], sessions: [push, session("a", "2026-12-14")] });
    await userEvent.selectOptions(await dropdown(), "training:push");
    expect(await pointsOf("Total weight and total reps, by session")).toEqual([
      "334 kg · 53 reps · Push · Mon 21 Dec",
    ]);
    await userEvent.selectOptions(await dropdown(), `exercise:${SQUAT.id}`);
    expect((await pointsOf("Weight, avg per round and reps, avg per round, by session"))[0]).toBe(
      "14,5 kg · 11,5 reps · Legs · Mon 14 Dec",
    );
    // Without weight only the reps are left.
    await userEvent.selectOptions(await dropdown(), `exercise:${ROW.id}`);
    expect((await pointsOf("Reps, avg per round, by session"))[0]).toBe(
      "10 reps · Legs · Mon 14 Dec",
    );
    expect(screen.queryByText("Weight, avg per round")).toBeNull();
  });

  it("leaves a session without weight out of the weight, not out of the reps (#600)", async () => {
    const squat = (id: string, date: string, weightKg: number | null, reps: number) => {
      const base = session(id, date);
      return { ...base, sets: [{ ...base.sets[0], weightKg, reps }] };
    };
    show({
      trainings: [training()],
      sessions: [
        squat("c", "2026-12-21", null, 14),
        squat("b", "2026-12-14", 42, 12),
        squat("a", "2026-12-07", 40, 10),
      ],
    });
    await userEvent.selectOptions(await dropdown(), `exercise:${SQUAT.id}`);
    expect(await pointsOf("Weight, avg per round and reps, avg per round, by session")).toEqual([
      "40 kg · 10 reps · Legs · Mon 07 Dec",
      "42 kg · 12 reps · Legs · Mon 14 Dec",
      "No weight · 14 reps · Legs · Mon 21 Dec",
    ]);
    const value = (name: string) => screen.getByText(name).parentElement?.textContent;
    expect(value("Weight, avg per round")).toContain("42 kg+2 kg");
    expect(value("Reps, avg per round")).toContain("14+4");
  });

  it("names the only session with a weight (#600)", async () => {
    const base = session("b", "2026-12-21");
    const without = { ...base, sets: base.sets.map((set) => ({ ...set, weightKg: null })) };
    show({ trainings: [training()], sessions: [without, session("a", "2026-12-14")] });
    await userEvent.selectOptions(await dropdown(), `exercise:${SQUAT.id}`);
    expect(await screen.findByText("Only session with weight")).toBeTruthy();
  });

  it("starts with 12 weeks and switches the period", async () => {
    show({
      trainings: [training()],
      sessions: [session("b", "2026-11-10"), session("a", "2026-06-01")],
    });
    await dropdown();
    const all = "Total weight and total reps, by session";
    expect(await pointsOf(all)).toHaveLength(1);
    await userEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(await pointsOf(all)).toHaveLength(2);
    await userEvent.click(screen.getByRole("radio", { name: "4 weeks" }));
    expect(screen.getByText("Not trained in this period.")).toBeTruthy();
  });

  it("continues the open session; with several open ones the trainings page decides", async () => {
    const open = training({ openWorkoutId: "w9" });
    show({ trainings: [open], sessions: [session("a", "2026-12-14")] });
    const link = await screen.findByRole("link", { name: "Continue" });
    expect(link.getAttribute("href")).toBe("/training/w9");
    expect(screen.getByText("Legs · not finished yet")).toBeTruthy();
    cleanup();
    show({ trainings: [open, training({ id: "t2", name: "Push", openWorkoutId: "w8" })] });
    const both = await screen.findByRole("link", { name: "Continue" });
    expect(both.getAttribute("href")).toBe("/training");
  });

  it("leads to the trainings when there are none, and starts the first one", async () => {
    show({});
    expect(await screen.findByText("No trainings yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to trainings" }).getAttribute("href")).toBe(
      "/training",
    );
    cleanup();
    show({ trainings: [training()] });
    expect(await screen.findByText("No finished trainings yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start" })).toBeTruthy();
  });

  it("leaves warm-ups out of the chart, the dropdown and 'Last' (#616)", async () => {
    const warmup = {
      ...session("w", "2026-12-21"),
      title: "Mobility",
      isWarmup: true,
      completedAt: "2026-12-21T09:00:00.000Z",
    };
    show({
      trainings: [training(), training({ id: "t2", name: "Mobility", isWarmup: true })],
      sessions: [warmup, session("a", "2026-12-21")],
    });
    const options = within(await dropdown()).getAllByRole("option");
    expect(options.map((option) => option.textContent)).not.toContain("Mobility");
    expect(await pointsOf("Total weight and total reps, by session")).toEqual([
      "334 kg · 53 reps · Legs · Mon 21 Dec",
    ]);
    expect(screen.getByText("Last: Mon 21 Dec · Legs · 29 min")).toBeTruthy();
  });

  it("shows the empty state when all finished sessions are warm-ups (#616)", async () => {
    show({
      trainings: [training({ isWarmup: true })],
      sessions: [{ ...session("w", "2026-12-21"), isWarmup: true }],
    });
    expect(await screen.findByText("No finished trainings yet.")).toBeTruthy();
    expect(screen.queryByText(/^Last:/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a failed load inside the card and tries again", async () => {
    let failed = false;
    show({
      trainings: [training()],
      "GET /api/v1/workouts?status=completed": () => {
        if (failed) return answer(200, { data: [session("a", "2026-12-14")] });
        failed = true;
        return answer(503, { error: { code: "unavailable", message: "Try again shortly." } });
      },
    });
    expect(await screen.findByText("Try again shortly.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await dropdown()).toBeTruthy();
  });
});
