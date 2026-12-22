"use client";

import { useEffect } from "react";
import { Pause, Play, RotateCcw, SkipForward, Volume2, VolumeX, X } from "lucide-react";
import { useIntervalTimer } from "@/features/training/hooks/useIntervalTimer";
import type { Beeper } from "@/features/training/lib/beeper";
import type { Phase, PhaseKind, TimerSettings } from "@/features/training/lib/timer";
import type { WakeLock } from "@/features/training/lib/wakeLock";

type TimerPanelProps = {
  settings: TimerSettings;
  /** Exercise names in lineup order, for "Now / Next". */
  names: string[];
  soundOn: boolean;
  onSoundChange: (on: boolean) => void;
  /** Every phase change: the session view follows the round and the exercise. */
  onPhase: (phase: Phase) => void;
  /** The phase colour for the page, or null while idle / done. */
  onTint: (kind: PhaseKind | null) => void;
  /** The first start (ms), the real start of the training. */
  onStart: (at: number) => void;
  /** Injected in tests. */
  now?: () => number;
  beeper?: Beeper;
  wakeLock?: WakeLock;
};

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * The interval timer (#512, mockup screen 2): phase label, big clock, "Now / Next", progress,
 * Start / Pause / Resume, skip, restart and the sound toggle. Start and Resume show a 5 s
 * countdown first, which the same button cancels (#569). Formats without phases (sets, flow)
 * get a plain stopwatch. Colour is never the only cue: the label says WORK or REST.
 */
export default function TimerPanel({
  settings,
  names,
  soundOn,
  onSoundChange,
  onPhase,
  onTint,
  onStart,
  now,
  beeper,
  wakeLock,
}: TimerPanelProps) {
  const timer = useIntervalTimer({ settings, soundOn, onPhase, now, beeper, wakeLock });
  const { state } = timer;
  const stopwatch = timer.phases.length === 0;
  const leadIn = state.status === "leadIn";
  const active = state.status === "running" || state.status === "paused";
  const kind = active && !stopwatch ? (state.phase?.kind ?? null) : null;

  useEffect(() => onTint(kind), [kind, onTint]);
  useEffect(() => {
    if (timer.startedAt !== null) onStart(timer.startedAt);
  }, [timer.startedAt, onStart]);

  const needsExercises =
    (settings.format === "circuit" || settings.format === "emom") && settings.exerciseCount === 0;
  const nameAt = (phase: Phase | null) => (phase ? (names[phase.exerciseIndex] ?? "") : "");
  const work = state.phase?.kind === "work";
  const label = leadIn
    ? "GET READY"
    : stopwatch
      ? "STOPWATCH"
      : state.status === "done"
        ? "DONE"
        : work
          ? "WORK"
          : "REST";
  const line = stopwatch
    ? null
    : leadIn
      ? `Next: ${work ? nameAt(state.phase) : "Rest"}`
      : state.status === "done"
        ? "Well done."
        : work
          ? `Now: ${nameAt(state.phase)}`
          : state.next
            ? `Next: ${nameAt(state.next)}`
            : "Last rest";
  const shown = stopwatch ? state.elapsedS : state.secondsLeft;
  const shownLabel = leadIn
    ? `Starts in ${state.leadInLeft} ${state.leadInLeft === 1 ? "second" : "seconds"}`
    : `${shown} seconds ${stopwatch ? "elapsed" : "left"}`;
  const main = {
    idle: { label: "Start", Icon: Play, onClick: timer.play },
    leadIn: { label: "Cancel", Icon: X, onClick: timer.cancel },
    running: { label: "Pause", Icon: Pause, onClick: timer.pause },
    paused: { label: "Resume", Icon: Play, onClick: timer.play },
    done: { label: "Again", Icon: RotateCcw, onClick: timer.restart },
  }[state.status];

  return (
    <section
      aria-label="Interval timer"
      className={`flex flex-col gap-3 surface-panel p-4 ${
        kind === "work" ? "ring-2 ring-accent" : ""
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={`text-eyebrow font-semibold tracking-wider ${
            kind === "work" ? "text-accent" : "text-subtle"
          }`}
        >
          {label}
        </span>
        {!stopwatch && state.phase && state.status !== "done" && (
          <span className="text-xs text-subtle">Round {state.phase.round}</span>
        )}
      </div>

      <p
        className="font-mono text-6xl leading-none font-semibold tabular-nums"
        aria-label={shownLabel}
      >
        {leadIn ? state.leadInLeft : clock(shown)}
      </p>
      {line && <p className="truncate text-base">{line}</p>}

      {!stopwatch && (
        <div
          className="h-1.5 overflow-hidden rounded-full surface-sunken"
          role="progressbar"
          aria-label="Phase progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(state.progress * 100)}
        >
          <div
            className={`h-full ${kind === "work" ? "bg-accent" : "bg-base-content/40"}`}
            style={{ width: `${state.progress * 100}%` }}
          />
        </div>
      )}

      {needsExercises ? (
        <p className="text-sm text-muted">Add an exercise to use the timer.</p>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-primary min-h-11 flex-1 gap-1.5"
            onClick={main.onClick}
          >
            <main.Icon size={18} aria-hidden />
            {main.label}
          </button>
          {!stopwatch && (
            <button
              type="button"
              aria-label="Skip phase"
              className="btn btn-ghost btn-square min-h-11 min-w-11"
              disabled={!active}
              onClick={timer.skip}
            >
              <SkipForward size={18} aria-hidden />
            </button>
          )}
          {state.status === "paused" && (
            <button
              type="button"
              aria-label="Restart timer"
              className="btn btn-ghost btn-square min-h-11 min-w-11"
              onClick={timer.restart}
            >
              <RotateCcw size={18} aria-hidden />
            </button>
          )}
          <button
            type="button"
            aria-label="Sound"
            aria-pressed={soundOn}
            className="btn btn-ghost btn-square min-h-11 min-w-11"
            onClick={() => onSoundChange(!soundOn)}
          >
            {soundOn ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}
          </button>
        </div>
      )}

      {!timer.wakeLockSupported ? (
        <p className="text-xs text-subtle">
          This browser may turn the screen off. Keep it awake in the phone settings.
        </p>
      ) : (
        state.status === "running" && (
          <p className="text-xs text-subtle">Screen stays on while the timer runs.</p>
        )
      )}
      <p className="sr-only" aria-live="assertive">
        {timer.announcement}
      </p>
    </section>
  );
}
