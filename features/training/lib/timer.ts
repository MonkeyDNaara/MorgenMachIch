import type { WorkoutFormat } from "@/lib/types/training";

/**
 * Interval timer engine (#511, decision 8 of #506) — pure, no UI, no clock of its own: every
 * function takes `now` in milliseconds. Time comes from timestamps (`now - startedAt`, minus
 * the paused time, plus skipped time), never from counting ticks, so a page in the background
 * or a throttled `setInterval` cannot drift. The UI (#512) ticks it and reads `stateAt(now)`.
 */

export type PhaseKind = "work" | "rest";

export type Phase = {
  kind: PhaseKind;
  durationS: number;
  /** 1-based round. */
  round: number;
  /** 0-based index into the session's exercise lineup. */
  exerciseIndex: number;
};

export type TimerSettings = {
  format: WorkoutFormat;
  workS: number | null;
  restS: number | null;
  rounds: number | null;
  exerciseCount: number;
};

/** EMOM: one exercise per minute unless the session says otherwise. */
export const EMOM_INTERVAL_S = 60;

/** The countdown before the timer starts or resumes ("lead-in", #569). */
export const LEAD_IN_S = 5;
const LEAD_IN_MS = LEAD_IN_S * 1000;

/**
 * The phases a format defines:
 * - `circuit`: every round, every exercise works `workS`, each work followed by `restS` rest
 *   (no rest phase when `restS` is 0 or empty);
 * - `emom`: every round, every exercise gets one interval (`workS`, default 60 s) — the next
 *   exercise starts on the minute;
 * - `sets` and `flow`: no phases; the timer is a plain stopwatch.
 */
export function buildPhases({
  format,
  workS,
  restS,
  rounds,
  exerciseCount,
}: TimerSettings): Phase[] {
  const roundCount = Math.max(rounds ?? 1, 1);
  const phases: Phase[] = [];
  if (exerciseCount < 1) return phases;
  for (let round = 1; round <= roundCount; round++) {
    for (let exerciseIndex = 0; exerciseIndex < exerciseCount; exerciseIndex++) {
      if (format === "circuit" && workS && workS > 0) {
        phases.push({ kind: "work", durationS: workS, round, exerciseIndex });
        if (restS && restS > 0)
          phases.push({ kind: "rest", durationS: restS, round, exerciseIndex });
      } else if (format === "emom") {
        phases.push({
          kind: "work",
          durationS: workS && workS > 0 ? workS : EMOM_INTERVAL_S,
          round,
          exerciseIndex,
        });
      }
    }
  }
  return phases;
}

/** The timer's own state — plain data, so it can be kept in React state or stored. */
export type Timer = {
  phases: Phase[];
  /** When `start` was called (ms), or null before the first start. */
  startedAt: number | null;
  /** When the running pause began (ms), or null while running. */
  pausedAt: number | null;
  /** Total length of the finished pauses (ms). */
  pausedMs: number;
  /** Time jumped over with "skip phase" (ms). */
  skippedMs: number;
  /** When the countdown before a start or resume began (ms), or null without one. */
  leadInAt: number | null;
};

export function createTimer(phases: Phase[]): Timer {
  return { phases, startedAt: null, pausedAt: null, pausedMs: 0, skippedMs: 0, leadInAt: null };
}

export const totalSeconds = (phases: Phase[]) =>
  phases.reduce((sum, phase) => sum + phase.durationS, 0);

/** Effective time on the timer at `now` (ms): wall time minus pauses plus skips. */
export function elapsedMs(timer: Timer, now: number): number {
  if (timer.startedAt === null) return 0;
  const until = timer.pausedAt ?? now;
  return Math.max(0, until - timer.startedAt - timer.pausedMs + timer.skippedMs);
}

export type TimerStatus = "idle" | "leadIn" | "running" | "paused" | "done";

export type TimerState = {
  status: TimerStatus;
  /** Whole seconds left in the countdown (5 … 1); 0 without one. */
  leadInLeft: number;
  /** Index of the current phase; the last one when done; -1 without phases. */
  phaseIndex: number;
  phase: Phase | null;
  /** The phase after the current one ("Next: …"), if any. */
  next: Phase | null;
  /** Whole seconds left in the phase, counted up (40, 39 … 1); 0 when done. */
  secondsLeft: number;
  /** Share of the current phase that has passed, 0–1. */
  progress: number;
  /** Seconds since the start (stopwatch for `sets` / `flow`), without pauses. */
  elapsedS: number;
  /** Length of the whole training in seconds; 0 for a stopwatch. */
  totalS: number;
};

/**
 * Applies a countdown that is over by `now`: the timer started or resumed at the moment it
 * ended, however late this is called. Without one, the same timer comes back.
 */
export function settle(timer: Timer, now: number): Timer {
  if (timer.leadInAt === null) return timer;
  const endedAt = timer.leadInAt + LEAD_IN_MS;
  if (now < endedAt) return timer;
  const ready = { ...timer, leadInAt: null };
  return ready.startedAt === null ? start(ready, endedAt) : resume(ready, endedAt);
}

/** Where the timer is at `now`; during the countdown the phase values stand still. */
export function stateAt(timer: Timer, now: number): TimerState {
  const settled = settle(timer, now);
  const state = phaseStateAt(settled, now);
  if (settled.leadInAt === null) return { ...state, leadInLeft: 0 };
  const left = Math.ceil((settled.leadInAt + LEAD_IN_MS - now) / 1000);
  return { ...state, status: "leadIn", leadInLeft: Math.min(left, LEAD_IN_S) };
}

function phaseStateAt(timer: Timer, now: number): Omit<TimerState, "leadInLeft"> {
  const { phases } = timer;
  const elapsed = elapsedMs(timer, now);
  const totalS = totalSeconds(phases);
  const base = { elapsedS: Math.floor(elapsed / 1000), totalS };

  if (timer.startedAt === null) {
    const first = phases[0] ?? null;
    return {
      ...base,
      status: "idle",
      phaseIndex: first ? 0 : -1,
      phase: first,
      next: phases[1] ?? null,
      secondsLeft: first?.durationS ?? 0,
      progress: 0,
    };
  }

  const status: TimerStatus = timer.pausedAt === null ? "running" : "paused";
  if (phases.length === 0) {
    return {
      ...base,
      status,
      phaseIndex: -1,
      phase: null,
      next: null,
      secondsLeft: 0,
      progress: 0,
    };
  }

  let start = 0;
  for (let index = 0; index < phases.length; index++) {
    const phase = phases[index];
    const end = start + phase.durationS * 1000;
    if (elapsed < end) {
      const inPhase = elapsed - start;
      return {
        ...base,
        status,
        phaseIndex: index,
        phase,
        next: phases[index + 1] ?? null,
        secondsLeft: Math.ceil((end - elapsed) / 1000),
        progress: inPhase / (phase.durationS * 1000),
      };
    }
    start = end;
  }

  const last = phases.length - 1;
  return {
    ...base,
    elapsedS: totalS,
    status: "done",
    phaseIndex: last,
    phase: phases[last],
    next: null,
    secondsLeft: 0,
    progress: 1,
  };
}

/** Begins the countdown to a start (idle) or resume (paused); otherwise nothing changes. */
export function startLeadIn(timer: Timer, now: number): Timer {
  const { status } = stateAt(timer, now);
  return status === "idle" || status === "paused" ? { ...timer, leadInAt: now } : timer;
}

/** Stops the countdown: the timer is what it was before the button was pressed. */
export function cancelLeadIn(timer: Timer): Timer {
  return { ...timer, leadInAt: null };
}

/** Starts the timer; a running or paused timer is left as it is (use `restart`). */
export function start(timer: Timer, now: number): Timer {
  return timer.startedAt === null ? { ...timer, startedAt: now } : timer;
}

export function pause(timer: Timer, now: number): Timer {
  if (timer.startedAt === null || timer.pausedAt !== null) return timer;
  if (stateAt(timer, now).status === "done") return timer;
  return { ...timer, pausedAt: now };
}

export function resume(timer: Timer, now: number): Timer {
  if (timer.pausedAt === null) return timer;
  return { ...timer, pausedAt: null, pausedMs: timer.pausedMs + (now - timer.pausedAt) };
}

/** Jumps to the start of the next phase (from a pause, it stays paused there). */
export function skip(timer: Timer, now: number): Timer {
  const state = stateAt(timer, now);
  if (timer.startedAt === null || state.status === "done" || state.phase === null) return timer;
  const intoPhase = state.progress * state.phase.durationS * 1000;
  const left = state.phase.durationS * 1000 - intoPhase;
  return { ...timer, skippedMs: timer.skippedMs + left };
}

/** Back to the first phase, not running. */
export function restart(timer: Timer): Timer {
  return createTimer(timer.phases);
}

export type TimerEvent =
  | { type: "phase"; phaseIndex: number; phase: Phase }
  | { type: "countdown"; secondsLeft: 3 | 2 | 1 }
  /** One second of the countdown before a start or resume. */
  | { type: "leadIn"; secondsLeft: number }
  /** That countdown is over; `first` is false for a resume, `phase` null for a stopwatch. */
  | { type: "started"; first: boolean; phase: Phase | null }
  | { type: "done" };

/**
 * What the UI should announce for the step from `before` to `now` (ms): the phase change
 * (only the latest one — after the page was hidden for 90 s there is one beep for where the
 * timer is now, not one per missed phase), the last 3 seconds of a phase, and the end. The
 * countdown before a start or resume announces each of its seconds and when it is over.
 * Call it on every tick with the previous tick's time.
 */
export function eventsBetween(timer: Timer, before: number, now: number): TimerEvent[] {
  if (now <= before) return [];
  if (timer.leadInAt !== null) return leadInEvents(timer, timer.leadInAt, before, now);
  if (timer.startedAt === null) return [];
  const from = stateAt(timer, before);
  const to = stateAt(timer, now);
  if (to.status === "done") return from.status === "done" ? [] : [{ type: "done" }];
  if (to.phase === null) return [];
  const events: TimerEvent[] = [];
  if (to.phaseIndex !== from.phaseIndex) {
    events.push({ type: "phase", phaseIndex: to.phaseIndex, phase: to.phase });
  }
  const samePhase = to.phaseIndex === from.phaseIndex;
  if (
    to.secondsLeft <= 3 &&
    to.secondsLeft >= 1 &&
    (!samePhase || to.secondsLeft < from.secondsLeft)
  ) {
    events.push({ type: "countdown", secondsLeft: to.secondsLeft as 3 | 2 | 1 });
  }
  return events;
}

function leadInEvents(timer: Timer, leadInAt: number, before: number, now: number): TimerEvent[] {
  const endedAt = leadInAt + LEAD_IN_MS;
  const settled = settle(timer, now);
  if (settled === timer) {
    const { leadInLeft } = stateAt(timer, now);
    return leadInLeft < stateAt(timer, before).leadInLeft
      ? [{ type: "leadIn", secondsLeft: leadInLeft }]
      : [];
  }
  const after = eventsBetween(settled, Math.max(before, endedAt), now);
  // Already past the first phase (the page was hidden): only where the timer is now.
  if (before >= endedAt || after.some((e) => e.type === "phase" || e.type === "done")) return after;
  const { phase } = stateAt(settled, now);
  return [{ type: "started", first: timer.startedAt === null, phase }, ...after];
}
