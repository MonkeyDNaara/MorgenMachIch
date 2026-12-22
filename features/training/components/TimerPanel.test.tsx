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
  const panel = (current: TimerSettings) => (
    <TimerPanel
      settings={current}
      names={["Goblet squat", "One-arm row"]}
      soundOn={soundOn}
      onSoundChange={() => {}}
      onPhase={onPhase}
      onTint={onTint}
      onStart={onStart}
      beeper={beeper}
      wakeLock={wakeLock}
    />
  );
  const view = render(panel(settings));
  const changeSettings = (next: TimerSettings) => view.rerender(panel(next));
  return { beeps, beeper, wakeLock, onPhase, onTint, onStart, changeSettings };
}

const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
/** Start or Resume, and the 5 s countdown before the timer runs (#569). */
const run = (name: "Start" | "Resume" = "Start") => {
  press(name);
  pass(5_000);
};
const COUNTS: BeepKind[] = ["count", "count", "count", "count", "count"];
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
    run();
    expect(beeper.unlock).toHaveBeenCalledTimes(1); // the tap unlocks audio (iOS)
    expect(label().textContent).toContain("WORK");
    expect(label().textContent).toContain("Now: Goblet squat");
    pass(6_750);
    expect(beeps).toEqual([...COUNTS, "phase"]); // the countdown and the start
    pass(3_000); // 9.75 s: 3, 2, 1
    expect(beeps).toEqual([...COUNTS, "phase", "count", "count", "count"]);
    expect(label().textContent).toContain("WORK");
    pass(250); // 10 s
    expect(beeps).toEqual([...COUNTS, "phase", "count", "count", "count", "phase"]);
    expect(label().textContent).toContain("REST");
    expect(label().textContent).toContain("Next: One-arm row");
    expect(screen.getByText("Rest", { selector: "[aria-live]" })).toBeTruthy();
    expect(onTint).toHaveBeenLastCalledWith("rest");
  });

  it("sound off: no sound plays and the screen still switches", () => {
    const { beeper, onTint } = setup({ soundOn: false });
    run();
    expect(onTint).toHaveBeenLastCalledWith("work");
    pass(10_000);
    expect(beeper.beep).not.toHaveBeenCalled();
    expect(label().textContent).toContain("REST");
    expect(onTint).toHaveBeenLastCalledWith("rest");
  });

  it("the end beeps once, says DONE and lifts the tint", () => {
    const { beeps, onTint } = setup();
    run();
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
    run();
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
    run();
    pass(4_000);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    pass(120_000);
    expect(label().textContent).toContain("0:06");
    run("Resume");
    pass(1_000);
    expect(label().textContent).toContain("0:05");
  });

  it("back from a locked phone: shows where the timer really is", () => {
    setup();
    run();
    // A hidden page gets no ticks: move the clock without running the interval.
    act(() => vi.setSystemTime(Date.now() + 12_000));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(label().textContent).toContain("REST");
    expect(label().textContent).toContain("0:03");
  });

  it("sets and flow get a stopwatch without phases", () => {
    setup({ settings: { format: "sets", workS: null, restS: null, rounds: 3, exerciseCount: 2 } });
    run();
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
    run();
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

describe("countdown on start and resume (#569)", () => {
  const live = () => label().querySelector("[aria-live]")?.textContent;

  it("start: shows 5 to 1 with one beep per second, then the full first phase", () => {
    const { beeps, onStart, onPhase, onTint } = setup();
    const pressedAt = Date.now();
    press("Start");
    expect(label().textContent).toContain("GET READY");
    expect(label().textContent).toContain("Next: Goblet squat");
    for (const second of [5, 4, 3, 2, 1]) {
      const unit = second === 1 ? "second" : "seconds";
      expect(screen.getByLabelText(`Starts in ${second} ${unit}`).textContent).toBe(`${second}`);
      expect(live()).toBe(second === 5 ? "Get ready, 5" : `${second}`);
      expect(beeps).toHaveLength(6 - second);
      if (second > 1) pass(1_000);
    }
    expect(onStart).not.toHaveBeenCalled();
    expect(onPhase).not.toHaveBeenCalled();
    expect(onTint).not.toHaveBeenCalledWith("work");
    pass(1_000);
    expect(beeps).toEqual([...COUNTS, "phase"]);
    expect(label().textContent).toContain("WORK");
    expect(label().textContent).toContain("0:10");
    expect(live()).toBe("Work");
    expect(onStart).toHaveBeenCalledExactlyOnceWith(pressedAt + 5_000);
    expect(onPhase).toHaveBeenCalledTimes(1);
  });

  it("resume: counts down first, then goes on with the time that was left", () => {
    const { beeps, onPhase } = setup();
    run();
    pass(4_000);
    press("Pause");
    beeps.length = 0;
    press("Resume");
    pass(4_000);
    expect(screen.getByLabelText("Starts in 1 second")).toBeTruthy();
    pass(1_000);
    expect(beeps).toEqual(COUNTS);
    expect(label().textContent).toContain("0:06");
    expect(live()).toBe("Work");
    expect(onPhase).toHaveBeenCalledTimes(1); // the session does not jump back on resume
  });

  it("cancelled: back to Start or to the paused time, and nothing beeps any more", () => {
    const { beeps, onStart, wakeLock } = setup();
    press("Start");
    pass(2_000);
    expect(wakeLock.enable).toHaveBeenCalled();
    press("Cancel");
    expect(live()).toBe("Countdown cancelled");
    pass(10_000);
    expect(beeps).toHaveLength(3);
    expect(onStart).not.toHaveBeenCalled();
    expect(wakeLock.disable).toHaveBeenCalled();
    run();
    pass(4_000);
    press("Pause");
    press("Resume");
    pass(3_000);
    press("Cancel");
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(label().textContent).toContain("0:06");
  });

  it("sound off: the countdown is shown without beeps", () => {
    const { beeper } = setup({ soundOn: false });
    press("Start");
    pass(2_000);
    expect(screen.getByLabelText("Starts in 3 seconds")).toBeTruthy();
    pass(3_000);
    expect(label().textContent).toContain("WORK");
    expect(beeper.beep).not.toHaveBeenCalled();
  });

  it("hidden during the countdown, back after it ended: the timer runs with the right time", () => {
    const { onStart } = setup();
    const pressedAt = Date.now();
    press("Start");
    act(() => vi.setSystemTime(pressedAt + 9_000));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(label().textContent).toContain("WORK");
    expect(label().textContent).toContain("0:06");
    expect(onStart).toHaveBeenCalledExactlyOnceWith(pressedAt + 5_000);
  });

  it("settings changed during the first countdown: cancelled, and the next start uses them", () => {
    const { beeps, onStart, changeSettings } = setup();
    press("Start");
    pass(2_000);
    changeSettings({ ...CIRCUIT, workS: 30 });
    expect(screen.getByRole("button", { name: "Start" })).toBeTruthy();
    expect(label().textContent).toContain("0:30");
    pass(10_000);
    expect(beeps).toHaveLength(3);
    expect(onStart).not.toHaveBeenCalled();
    run();
    expect(label().textContent).toContain("WORK");
    expect(label().textContent).toContain("0:30");
  });

  it("phases cannot be skipped during the countdown", () => {
    setup();
    press("Start");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Skip phase" }).disabled).toBe(
      true,
    );
  });

  it("the stopwatch counts down too, so its sound can be switched off", () => {
    const { beeps } = setup({
      settings: { format: "flow", workS: null, restS: null, rounds: null, exerciseCount: 0 },
    });
    expect(screen.getByRole("button", { name: "Sound" })).toBeTruthy();
    run();
    expect(beeps).toEqual(COUNTS);
    expect(label().textContent).toContain("STOPWATCH");
    expect(label().textContent).toContain("0:00");
    pass(3_000);
    expect(label().textContent).toContain("0:03");
  });
});
