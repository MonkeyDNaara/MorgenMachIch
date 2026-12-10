// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import TimerPanel from "@/features/training/components/TimerPanel";
import type { BeepKind } from "@/features/training/lib/beeper";
import type { TimerSettings } from "@/features/training/lib/timer";
import type { WakeLock } from "@/features/training/lib/wakeLock";

const CIRCUIT: TimerSettings = {
  format: "circuit",
  workS: 10,
  restS: 5,
  rounds: 1,
  exerciseCount: 2,
};

function setup({
  settings = CIRCUIT,
  soundOn = true,
  wakeLockSupported = true,
}: { settings?: TimerSettings; soundOn?: boolean; wakeLockSupported?: boolean } = {}) {
  const beeps: BeepKind[] = [];
  const beeper = { unlock: vi.fn(), beep: vi.fn((kind: BeepKind) => void beeps.push(kind)) };
  const wakeLock: WakeLock = {
    supported: wakeLockSupported,
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    onVisible: vi.fn(async () => {}),
  };
  const onPhase = vi.fn();
  const onTint = vi.fn();
  const onStart = vi.fn();
  render(
    <TimerPanel
      settings={settings}
      names={["Goblet squat", "One-arm row"]}
      soundOn={soundOn}
      onSoundChange={() => {}}
      onPhase={onPhase}
      onTint={onTint}
      onStart={onStart}
      beeper={beeper}
      wakeLock={wakeLock}
    />,
  );
  return { beeps, beeper, wakeLock, onPhase, onTint, onStart };
}

const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const label = () => screen.getByRole("region", { name: "Interval timer" });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T08:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("phase changes are noticed without looking (#512)", () => {
  it("work ends with sound on: three short beeps, then REST at 0", () => {
    const { beeps, beeper, onTint } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(beeper.unlock).toHaveBeenCalledTimes(1); // the tap unlocks audio (iOS)
    expect(label().textContent).toContain("WORK");
    expect(label().textContent).toContain("Now: Goblet squat");
    pass(6_750);
    expect(beeps).toEqual(["phase"]); // the start
    pass(3_000); // 9.75 s: 3, 2, 1
    expect(beeps).toEqual(["phase", "count", "count", "count"]);
    expect(label().textContent).toContain("WORK");
    pass(250); // 10 s
    expect(beeps).toEqual(["phase", "count", "count", "count", "phase"]);
    expect(label().textContent).toContain("REST");
    expect(label().textContent).toContain("Next: One-arm row");
    expect(screen.getByText("Rest", { selector: "[aria-live]" })).toBeTruthy();
    expect(onTint).toHaveBeenLastCalledWith("rest");
  });

  it("sound off: no sound plays and the screen still switches", () => {
    const { beeper, onTint } = setup({ soundOn: false });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(onTint).toHaveBeenLastCalledWith("work");
    pass(10_000);
    expect(beeper.beep).not.toHaveBeenCalled();
    expect(label().textContent).toContain("REST");
    expect(onTint).toHaveBeenLastCalledWith("rest");
  });

  it("the end beeps once, says DONE and lifts the tint", () => {
    const { beeps, onTint } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    pass(30_000);
    expect(beeps.filter((b) => b === "done")).toHaveLength(1);
    expect(label().textContent).toContain("DONE");
    expect(onTint).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("button", { name: "Again" })).toBeTruthy();
  });
});

describe("controls (#512)", () => {
  it("skip goes to the next phase and the session follows it", () => {
    const { onPhase, onStart } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(onStart).toHaveBeenCalledWith(Date.now());
    expect(onPhase).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "work", exerciseIndex: 0 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Skip phase" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip phase" }));
    expect(onPhase).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "work", exerciseIndex: 1 }),
    );
    expect(label().textContent).toContain("Now: One-arm row");
    expect(label().textContent).toContain("0:10");
  });

  it("pause keeps the time; resume goes on from there", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    pass(4_000);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    pass(120_000);
    expect(label().textContent).toContain("0:06");
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    pass(1_000);
    expect(label().textContent).toContain("0:05");
  });

  it("back from a locked phone: shows where the timer really is", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    // A hidden page gets no ticks: move the clock without running the interval.
    act(() => vi.setSystemTime(Date.now() + 12_000));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(label().textContent).toContain("REST");
    expect(label().textContent).toContain("0:03");
  });

  it("sets and flow get a stopwatch without phases", () => {
    setup({ settings: { format: "sets", workS: null, restS: null, rounds: 3, exerciseCount: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    pass(65_000);
    expect(label().textContent).toContain("STOPWATCH");
    expect(label().textContent).toContain("1:05");
    expect(screen.queryByRole("button", { name: "Skip phase" })).toBeNull();
  });

  it("a circuit without exercises cannot start", () => {
    setup({ settings: { ...CIRCUIT, exerciseCount: 0 } });
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(screen.getByText("Add an exercise to use the timer.")).toBeTruthy();
  });
});

describe("screen stays on while training (#512)", () => {
  it("holds the wake lock while running, lets go on pause, asks again on return", () => {
    const { wakeLock } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(wakeLock.enable).toHaveBeenCalled();
    expect(screen.getByText("Screen stays on while the timer runs.")).toBeTruthy();
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(wakeLock.onVisible).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(wakeLock.disable).toHaveBeenCalled();
  });

  it("unsupported browser: a hint says the screen may turn off", () => {
    setup({ wakeLockSupported: false });
    expect(screen.getByText(/may turn the screen off/)).toBeTruthy();
  });
});
