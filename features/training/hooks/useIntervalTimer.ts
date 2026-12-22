"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createBeeper, type Beeper } from "@/features/training/lib/beeper";
import {
  buildPhases,
  cancelLeadIn,
  createTimer,
  eventsBetween,
  pause,
  restart,
  settle,
  skip,
  startLeadIn,
  stateAt,
  type Phase,
  type Timer,
  type TimerSettings,
} from "@/features/training/lib/timer";
import { createWakeLock, type WakeLock } from "@/features/training/lib/wakeLock";

/** How often the clock is redrawn; the time itself always comes from timestamps (#511). */
const TICK_MS = 250;

const phaseName = (phase: Phase) => (phase.kind === "work" ? "Work" : "Rest");

type Options = {
  settings: TimerSettings;
  soundOn: boolean;
  /** Called on every phase change (also after a jump), e.g. to follow the round. */
  onPhase?: (phase: Phase) => void;
  /** Injected in tests. */
  now?: () => number;
  beeper?: Beeper;
  wakeLock?: WakeLock;
};

/**
 * The interval timer in the session view (#512): ticks the engine from #511, beeps 3-2-1 and
 * on every phase change (when sound is on), keeps the screen awake while running and tells
 * screen readers about phase changes. Start and resume count down 5 seconds first (#569).
 * Settings changes rebuild the phases only before the start and cancel a countdown to it.
 */
export function useIntervalTimer({
  settings,
  soundOn,
  onPhase,
  now = Date.now,
  beeper: injectedBeeper,
  wakeLock: injectedWakeLock,
}: Options) {
  const phases = useMemo(
    () => buildPhases(settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the fields are the dependency
    [settings.format, settings.workS, settings.restS, settings.rounds, settings.exerciseCount],
  );
  const [timer, setTimer] = useState<Timer>(() => createTimer(phases));
  const [builtFrom, setBuiltFrom] = useState(phases);
  if (builtFrom !== phases && timer.startedAt === null) {
    setBuiltFrom(phases);
    setTimer(createTimer(phases));
  }
  const [clock, setClock] = useState(() => now());
  const [announcement, setAnnouncement] = useState("");

  const beeper = useMemo(() => injectedBeeper ?? createBeeper(), [injectedBeeper]);
  const wakeLock = useMemo(() => injectedWakeLock ?? createWakeLock(), [injectedWakeLock]);
  const lastTick = useRef(clock);
  const live = useRef({ timer, soundOn, onPhase, now });
  // The interval reads the newest values from here instead of restarting on every render.
  useEffect(() => {
    live.current = { timer, soundOn, onPhase, now };
  });

  const state = stateAt(timer, clock);
  const ticking = state.status === "running" || state.status === "leadIn";

  useEffect(() => {
    if (!ticking) return;
    const tick = () => {
      const { timer: current, soundOn: sound, onPhase: follow, now: read } = live.current;
      const at = read();
      for (const event of eventsBetween(current, lastTick.current, at)) {
        if (event.type === "countdown") {
          if (sound) beeper.beep("count");
        } else if (event.type === "leadIn") {
          if (sound) beeper.beep("count");
          setAnnouncement(`${event.secondsLeft}`);
        } else if (event.type === "started") {
          setAnnouncement(event.phase ? phaseName(event.phase) : "Stopwatch running");
          // A resume goes on in the same phase: no phase signal, the session stays put.
          if (event.first && event.phase) {
            if (sound) beeper.beep("phase");
            follow?.(event.phase);
          }
        } else if (event.type === "phase") {
          if (sound) beeper.beep("phase");
          setAnnouncement(phaseName(event.phase));
          follow?.(event.phase);
        } else {
          if (sound) beeper.beep("done");
          setAnnouncement("Timer done");
        }
      }
      lastTick.current = at;
      setTimer((t) => settle(t, at));
      setClock(at);
    };
    const interval = setInterval(tick, TICK_MS);
    // Back from the background: catch up at once instead of on the next tick.
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tick();
        void wakeLock.onVisible();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ticking, beeper, wakeLock]);

  useEffect(() => {
    if (ticking) void wakeLock.enable();
    else void wakeLock.disable();
  }, [ticking, wakeLock]);
  useEffect(() => () => void wakeLock.disable(), [wakeLock]);

  function apply(change: (timer: Timer, at: number) => Timer) {
    const at = now();
    const next = change(timer, at);
    lastTick.current = at;
    setTimer(next);
    setClock(at);
    return { next, at };
  }

  /** A phase reached by a tap (skip) is announced like one reached by time. */
  function announce(phase: Phase) {
    if (soundOn) beeper.beep("phase");
    setAnnouncement(phaseName(phase));
    onPhase?.(phase);
  }

  return {
    state,
    phases,
    startedAt: timer.startedAt,
    announcement,
    wakeLockSupported: wakeLock.supported,
    /** Counts down to a start or resume; the first tap also unlocks audio (iOS needs a user gesture). */
    play() {
      beeper.unlock();
      const { next, at } = apply(startLeadIn);
      const { status, leadInLeft } = stateAt(next, at);
      if (status !== "leadIn") return;
      if (soundOn) beeper.beep("count");
      setAnnouncement(`Get ready, ${leadInLeft}`);
    },
    cancel() {
      apply(cancelLeadIn);
      setAnnouncement("Countdown cancelled");
    },
    pause: () => void apply(pause),
    skip() {
      const { next, at } = apply(skip);
      const after = stateAt(next, at);
      if (after.status === "done") {
        if (soundOn) beeper.beep("done");
        setAnnouncement("Timer done");
      } else if (after.phase) announce(after.phase);
    },
    restart: () => void apply((t) => restart(t)),
  };
}
