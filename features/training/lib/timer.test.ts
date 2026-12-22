import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPhases,
  cancelLeadIn,
  createTimer,
  eventsBetween,
  pause,
  restart,
  resume,
  settle,
  skip,
  start,
  startLeadIn,
  stateAt,
  totalSeconds,
  type Timer,
} from "@/features/training/lib/timer";

const circuit = (exerciseCount = 6) =>
  buildPhases({ format: "circuit", workS: 40, restS: 20, rounds: 3, exerciseCount });

/** The clock is faked; the engine only ever sees `Date.now()`. */
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T08:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const later = (ms: number) => {
  vi.advanceTimersByTime(ms);
  return Date.now();
};

describe("phases follow the format (#511)", () => {
  it("circuit 40/20, 6 exercises × 3 rounds: 18 work phases of 40 s, each followed by 20 s rest", () => {
    const phases = circuit();
    const work = phases.filter((p) => p.kind === "work");
    expect(work).toHaveLength(18);
    expect(work.every((p) => p.durationS === 40)).toBe(true);
    phases.forEach((phase, i) => {
      if (phase.kind === "work")
        expect(phases[i + 1]).toMatchObject({ kind: "rest", durationS: 20 });
    });
    expect(phases.slice(0, 3)).toEqual([
      { kind: "work", durationS: 40, round: 1, exerciseIndex: 0 },
      { kind: "rest", durationS: 20, round: 1, exerciseIndex: 0 },
      { kind: "work", durationS: 40, round: 1, exerciseIndex: 1 },
    ]);
    expect(phases.at(-2)).toMatchObject({ round: 3, exerciseIndex: 5, kind: "work" });
    expect(totalSeconds(phases)).toBe(18 * 60);
  });

  it("EMOM, 4 exercises × 5 rounds: the next exercise on every minute, done after 20 minutes", () => {
    const phases = buildPhases({
      format: "emom",
      workS: null,
      restS: null,
      rounds: 5,
      exerciseCount: 4,
    });
    expect(phases).toHaveLength(20);
    expect(phases.map((p) => p.exerciseIndex).slice(0, 6)).toEqual([0, 1, 2, 3, 0, 1]);
    let timer = start(createTimer(phases), Date.now());
    expect(stateAt(timer, later(60_000))).toMatchObject({ phaseIndex: 1, secondsLeft: 60 });
    expect(stateAt(timer, later(19 * 60_000 - 1))).toMatchObject({
      status: "running",
      secondsLeft: 1,
    });
    expect(stateAt(timer, later(1)).status).toBe("done");
    timer = restart(timer);
    expect(stateAt(timer, Date.now()).status).toBe("idle");
  });

  it("a circuit without rest has only work phases; sets and flow are a stopwatch", () => {
    const noRest = buildPhases({
      format: "circuit",
      workS: 45,
      restS: 0,
      rounds: 2,
      exerciseCount: 3,
    });
    expect(noRest.every((p) => p.kind === "work")).toBe(true);
    expect(noRest).toHaveLength(6);
    for (const format of ["sets", "flow"] as const) {
      expect(buildPhases({ format, workS: 40, restS: 20, rounds: 3, exerciseCount: 6 })).toEqual(
        [],
      );
    }
    expect(
      buildPhases({ format: "circuit", workS: 40, restS: 20, rounds: 3, exerciseCount: 0 }),
    ).toEqual([]);

    const stopwatch = start(createTimer([]), Date.now());
    expect(stateAt(stopwatch, later(125_000))).toMatchObject({
      status: "running",
      elapsedS: 125,
      totalS: 0,
    });
  });
});

describe("time does not drift (#511)", () => {
  it("locked for 90 s in second 10 of a 40 s work phase: shows what 90 s later really is", () => {
    const timer = start(createTimer(circuit()), Date.now());
    expect(stateAt(timer, later(10_000))).toMatchObject({ phaseIndex: 0, secondsLeft: 30 });
    // 10 + 90 = 100 s: work 0–40, rest 40–60, work 60–100 → the start of rest 2 (index 3).
    expect(stateAt(timer, later(90_000))).toMatchObject({
      phaseIndex: 3,
      phase: { kind: "rest", exerciseIndex: 1 },
      secondsLeft: 20,
    });
  });

  it("a 5-minute jump lands on the right phase and announces only where it is now", () => {
    const timer = start(createTimer(circuit()), Date.now());
    const before = later(5_000);
    const now = later(5 * 60_000); // 305 s: 5 full exercises (300 s), then 5 s into work 6
    expect(stateAt(timer, now)).toMatchObject({
      phaseIndex: 10,
      phase: { kind: "work", exerciseIndex: 5, round: 1 },
      secondsLeft: 35,
    });
    expect(eventsBetween(timer, before, now)).toEqual([
      {
        type: "phase",
        phaseIndex: 10,
        phase: { kind: "work", durationS: 40, round: 1, exerciseIndex: 5 },
      },
    ]);
  });

  it("paused for 2 minutes and resumed: the same time is left as when it was paused", () => {
    let timer = start(createTimer(circuit()), Date.now());
    timer = pause(timer, later(12_000));
    const paused = stateAt(timer, Date.now());
    expect(paused).toMatchObject({ status: "paused", secondsLeft: 28 });
    expect(stateAt(timer, later(120_000))).toMatchObject({ status: "paused", secondsLeft: 28 });
    timer = resume(timer, Date.now());
    expect(stateAt(timer, Date.now())).toMatchObject({
      status: "running",
      secondsLeft: 28,
      phaseIndex: 0,
    });
    expect(stateAt(timer, later(28_000))).toMatchObject({ phaseIndex: 1, secondsLeft: 20 });
    expect(stateAt(timer, Date.now()).elapsedS).toBe(40);
  });
});

describe("controls (#511)", () => {
  it("skip jumps to the start of the next phase, also while paused", () => {
    let timer = start(createTimer(circuit()), Date.now());
    timer = skip(timer, later(15_000));
    expect(stateAt(timer, Date.now())).toMatchObject({
      phaseIndex: 1,
      secondsLeft: 20,
      progress: 0,
    });
    timer = pause(timer, later(5_000));
    timer = skip(timer, Date.now());
    expect(stateAt(timer, later(30_000))).toMatchObject({
      status: "paused",
      phaseIndex: 2,
      secondsLeft: 40,
    });
  });

  it("idle shows the first phase; start, pause and resume are no-ops when they do not apply", () => {
    const idle = createTimer(circuit());
    expect(stateAt(idle, Date.now())).toMatchObject({
      status: "idle",
      phaseIndex: 0,
      secondsLeft: 40,
    });
    expect(pause(idle, Date.now())).toBe(idle);
    expect(skip(idle, Date.now())).toBe(idle);
    const running = start(idle, Date.now());
    expect(start(running, later(1000))).toBe(running);
    expect(resume(running, Date.now())).toBe(running);
  });

  it("the end is done with nothing left; pausing a finished timer changes nothing", () => {
    const short = buildPhases({
      format: "circuit",
      workS: 10,
      restS: 5,
      rounds: 1,
      exerciseCount: 1,
    });
    const timer: Timer = start(createTimer(short), Date.now());
    const done = stateAt(timer, later(15_000));
    expect(done).toMatchObject({
      status: "done",
      secondsLeft: 0,
      progress: 1,
      elapsedS: 15,
      next: null,
    });
    expect(pause(timer, Date.now())).toBe(timer);
    expect(skip(timer, Date.now())).toBe(timer);
  });
});

describe("events for the UI (#511)", () => {
  it("announces the phase change, the last 3 seconds once each, and the end", () => {
    const short = buildPhases({
      format: "circuit",
      workS: 10,
      restS: 5,
      rounds: 1,
      exerciseCount: 1,
    });
    const timer = start(createTimer(short), Date.now());
    const seen: string[] = [];
    let previous = Date.now();
    for (let i = 0; i < 16 * 4; i++) {
      const now = later(250);
      for (const event of eventsBetween(timer, previous, now)) {
        seen.push(event.type === "countdown" ? `${event.secondsLeft}` : event.type);
      }
      previous = now;
    }
    expect(seen).toEqual(["3", "2", "1", "phase", "3", "2", "1", "done"]);
  });

  it("is silent before the start and for a step back in time", () => {
    const timer = createTimer(circuit());
    expect(eventsBetween(timer, Date.now(), later(5000))).toEqual([]);
    const running = start(timer, Date.now());
    expect(eventsBetween(running, Date.now(), Date.now() - 1)).toEqual([]);
  });
});

describe("countdown before the timer runs (#569)", () => {
  it("first start: counts 5 to 1, then the first phase begins with its full length", () => {
    const pressedAt = Date.now();
    const timer = startLeadIn(createTimer(circuit()), pressedAt);
    expect(stateAt(timer, pressedAt)).toMatchObject({
      status: "leadIn",
      leadInLeft: 5,
      phaseIndex: 0,
      secondsLeft: 40,
      elapsedS: 0,
    });
    expect(stateAt(timer, later(4_999))).toMatchObject({ status: "leadIn", leadInLeft: 1 });
    expect(stateAt(timer, later(1))).toMatchObject({
      status: "running",
      leadInLeft: 0,
      phaseIndex: 0,
      secondsLeft: 40,
      elapsedS: 0,
    });
    expect(settle(timer, Date.now()).startedAt).toBe(pressedAt + 5_000);
  });

  it("resume with 12 seconds left: the countdown takes nothing from the phase or the training", () => {
    let timer = start(createTimer(circuit()), Date.now());
    timer = pause(timer, later(28_000));
    timer = startLeadIn(timer, later(60_000));
    expect(stateAt(timer, later(3_000))).toMatchObject({
      status: "leadIn",
      leadInLeft: 2,
      secondsLeft: 12,
      elapsedS: 28,
    });
    expect(stateAt(timer, later(2_000))).toMatchObject({
      status: "running",
      secondsLeft: 12,
      elapsedS: 28,
    });
    expect(stateAt(timer, later(12_000))).toMatchObject({ phaseIndex: 1, secondsLeft: 20 });
  });

  it("cancelled: the timer is exactly what it was before", () => {
    const idle = createTimer(circuit());
    expect(cancelLeadIn(startLeadIn(idle, Date.now()))).toEqual(idle);
    const paused = pause(start(idle, Date.now()), later(7_000));
    expect(cancelLeadIn(startLeadIn(paused, later(1_000)))).toEqual(paused);
  });

  it("does nothing while running, counting down or done", () => {
    const counting = startLeadIn(createTimer(circuit()), Date.now());
    expect(startLeadIn(counting, later(1_000))).toBe(counting);
    const running = start(createTimer(circuit()), Date.now());
    expect(startLeadIn(running, later(1_000))).toBe(running);
    later(18 * 60_000);
    expect(startLeadIn(running, Date.now())).toBe(running);
  });

  it("announces every second once, then the start, and no countdown before the next phase", () => {
    const short = buildPhases({
      format: "circuit",
      workS: 10,
      restS: 5,
      rounds: 1,
      exerciseCount: 1,
    });
    const timer = startLeadIn(createTimer(short), Date.now());
    const seen: string[] = [];
    let previous = Date.now();
    for (let i = 0; i < 16 * 4; i++) {
      const now = later(250);
      for (const event of eventsBetween(timer, previous, now)) {
        seen.push("secondsLeft" in event ? `${event.type} ${event.secondsLeft}` : event.type);
      }
      previous = now;
    }
    expect(seen).toEqual([
      ...["leadIn 4", "leadIn 3", "leadIn 2", "leadIn 1", "started"],
      ...["countdown 3", "countdown 2", "countdown 1", "phase"],
    ]);
  });

  it("hidden until long after the countdown: right time, and only the current phase announced", () => {
    const pressedAt = Date.now();
    const timer = startLeadIn(createTimer(circuit()), pressedAt);
    const now = later(5_000 + 45_000);
    expect(stateAt(timer, now)).toMatchObject({
      status: "running",
      phaseIndex: 1,
      secondsLeft: 15,
    });
    expect(eventsBetween(timer, pressedAt, now).map((e) => e.type)).toEqual(["phase"]);
  });
});
