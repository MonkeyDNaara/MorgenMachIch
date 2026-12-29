"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CloudOff,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import DiscardSessionDialog from "@/features/training/components/DiscardSessionDialog";
import ExercisePicker from "@/features/training/components/ExercisePicker";
import FinishSheet from "@/features/training/components/FinishSheet";
import NumberField from "@/features/training/components/NumberField";
import TimerPanel from "@/features/training/components/TimerPanel";
import { useTrainingSession } from "@/features/training/hooks/useTrainingSession";
import type { SaveStatus } from "@/features/training/lib/autosave";
import type { Phase, PhaseKind } from "@/features/training/lib/timer";
import {
  formatWeight,
  parseCountUpTo,
  parseReps,
  parseWeight,
} from "@/features/training/lib/numberInput";
import {
  addExercise,
  canAddExercise,
  lineupOf,
  maxRounds,
  sessionMinutes,
  moveExercise,
  removeExercise,
  roundCount,
  setAt,
  withReps,
  withRounds,
  withWeight,
} from "@/features/training/lib/sessionModel";
import { TrainingRequestError } from "@/features/training/lib/trainingApi";
import { workoutTitle } from "@/features/training/lib/trainingSummary";
import {
  REST_S_MAX,
  WORKOUT_SETS_MAX,
  WORK_S_MAX,
  WORKOUT_TITLE_MAX,
  WorkoutFormatSchema,
  type WorkoutFormat,
} from "@/lib/types/training";

/** Work and rest fields accept what the server accepts (#532). */
const parseWorkS = parseCountUpTo(WORK_S_MAX);
const parseRestS = parseCountUpTo(REST_S_MAX);

const COLUMN = "mx-auto w-full max-w-3xl px-4 sm:px-6";

const FORMAT_LABEL: Record<WorkoutFormat, string> = {
  circuit: "Circuit (work / rest)",
  emom: "EMOM",
  sets: "Sets",
  flow: "Flow",
};

const SAVE_TEXT: Record<SaveStatus, string> = {
  saved: "draft saved",
  pending: "saving…",
  saving: "saving…",
  error: "not saved",
};

type SessionViewProps = {
  id: string;
  /** Injected in tests; the page uses the browser's `fetch`. */
  fetchImpl?: typeof fetch;
};

/**
 * /training/[id] (#433, mockup screen 2): log a training on the phone — reps per exercise for
 * the current round, previous rounds stay editable, every change is saved on its own. The
 * interval timer (#512) sits above the rows; its phases follow the round and the exercise and
 * tint the page. "Finish training" opens the finish sheet. A warm-up has no reps and weight
 * fields, only the planned weight as text (#616).
 */
export default function SessionView({ id, fetchImpl }: SessionViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const session = useTrainingSession(id, fetchImpl);
  const { state } = session;
  const [round, setRound] = useState(1);
  const [editing, setEditing] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [tint, setTint] = useState<PhaseKind | null>(null);
  // The exercise the timer is on (round + position), highlighted in that round.
  const [active, setActive] = useState<{ round: number; position: number } | null>(null);
  const [timerStart, setTimerStart] = useState<number | null>(null);

  // Stable callbacks: the timer calls them from its effects.
  const followPhase = useCallback((phase: Phase) => {
    setRound(phase.round);
    setActive({ round: phase.round, position: phase.exerciseIndex });
    document
      .getElementById(`exercise-row-${phase.exerciseIndex}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, []);
  // Only the tint changes here; the highlight hides while it is null. Clearing `active` here
  // raced with the first start: a late mount effect could wipe the phase just set (#525 CI).
  const onTint = useCallback((kind: PhaseKind | null) => setTint(kind), []);
  const onTimerStart = useCallback((at: number) => setTimerStart((t) => t ?? at), []);

  if (state.phase === "loading") {
    return (
      <div className={`${COLUMN} pt-8`} role="status" aria-live="polite">
        <div className="h-40 animate-pulse rounded-box surface-sunken" />
        <span className="sr-only">Loading the training…</span>
      </div>
    );
  }
  if (state.phase === "not-found") {
    return (
      <div className={`${COLUMN} flex flex-col items-start gap-3 pt-8`}>
        <h1 className="text-title">Training not found</h1>
        <p className="text-sm text-muted">It may have been deleted.</p>
        <BackLink />
      </div>
    );
  }
  if (state.phase === "error") {
    return (
      <div className={`${COLUMN} pt-8`}>
        <div role="alert" className="flex flex-col items-start gap-3 surface-panel p-5">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert size={18} strokeWidth={1.8} className="text-error" aria-hidden />
            The training could not be loaded
          </p>
          <p className="text-sm text-muted">{state.error.message}</p>
          <button
            type="button"
            className="btn btn-outline min-h-11 gap-1.5"
            onClick={session.reload}
          >
            <RefreshCw size={16} strokeWidth={1.8} aria-hidden />
            Try again
          </button>
        </div>
      </div>
    );
  }

  const { workout, exercises, last } = state;
  const rounds = roundCount(workout);
  const current = Math.min(round, rounds);
  const lineup = lineupOf(workout);
  const nameOf = (exerciseId: string) =>
    exercises.find((e) => e.id === exerciseId)?.name ?? "Exercise";
  const completed = workout.status === "completed";
  const { isWarmup } = workout;
  // EMOM has no rest: the next interval starts at once, so the field would do nothing.
  const emom = workout.format === "emom";
  // The timer's first start is the real start; without the timer, the draft's creation.
  const durationMin =
    workout.durationMin ??
    sessionMinutes(timerStart === null ? workout.createdAt : new Date(timerStart).toISOString());

  async function finish(notes: string | null, date: string) {
    const done = await session.complete({ ...workout, notes, durationMin }, date);
    setFinishing(false);
    notify(`${workoutTitle(done)} completed`, {
      action: {
        label: "Undo",
        onAction: async () => {
          try {
            await session.reopen(done.id);
          } catch (error) {
            // e.g. the next session of this training is already open (#573).
            notify(
              error instanceof TrainingRequestError
                ? error.message
                : "Undo failed. Check the connection.",
            );
            return;
          }
          router.push(`/training/${done.id}`);
        },
      },
    });
    router.push("/training");
  }

  return (
    <div
      className={`flex min-h-dvh flex-col gap-5 pt-6 pb-28 motion-safe:transition-colors motion-safe:duration-300 ${
        tint === "work" ? "bg-phase-work" : tint === "rest" ? "bg-phase-rest" : ""
      }`}
    >
      <header className={`${COLUMN} flex flex-col gap-2`}>
        <BackLink />
        <h1 className="text-title">{workoutTitle(workout)}</h1>
        <p className="flex items-center gap-2 text-sm text-muted" aria-live="polite">
          <span>
            Round {current} / {rounds}
          </span>
          <span aria-hidden>·</span>
          {isWarmup && (
            <>
              <span>Warm-up</span>
              <span aria-hidden>·</span>
            </>
          )}
          {completed ? (
            <span className="flex items-center gap-1 text-success">
              <CircleCheck size={14} strokeWidth={2} aria-hidden /> completed
            </span>
          ) : (
            <SaveState status={session.saveStatus} onRetry={session.retrySave} />
          )}
        </p>
      </header>

      <details className={`${COLUMN} group`}>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm text-subtle outline-none! focus-visible:shadow-focus">
          Settings: {FORMAT_LABEL[workout.format]}
          {workout.workS !== null &&
            (emom
              ? ` · ${workout.workS} s`
              : ` · ${workout.workS} s / ${workout.restS ?? 0} s`)}{" "}
          · {rounds} rounds
        </summary>
        <div className="mt-2 grid grid-cols-2 gap-3 surface-panel p-4 sm:grid-cols-4">
          <label className="col-span-2 flex flex-col gap-1 text-sm">
            Title
            <input
              type="text"
              value={workout.title ?? ""}
              maxLength={WORKOUT_TITLE_MAX}
              onChange={(event) => {
                const title = event.target.value;
                session.edit((w) => ({ ...w, title: title.trim() ? title : null }));
              }}
              className="input min-h-11 w-full text-base"
            />
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-sm">
            Format
            <select
              value={workout.format}
              onChange={(event) => {
                const format = WorkoutFormatSchema.parse(event.target.value);
                session.edit((w) => ({ ...w, format }));
              }}
              className="select min-h-11 w-full text-base"
            >
              {WorkoutFormatSchema.options.map((format) => (
                <option key={format} value={format}>
                  {FORMAT_LABEL[format]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Rounds
            <NumberField
              label="Rounds"
              value={rounds}
              inputMode="numeric"
              parse={(text) => {
                const n = parseReps(text);
                return n === null || (n !== undefined && (n < 1 || n > maxRounds(workout)))
                  ? undefined
                  : n;
              }}
              commitOnBlur
              onCommit={(n) => n !== null && session.edit((w) => withRounds(w, n))}
              onInvalid={() => notify(`Rounds: enter a number from 1 to ${maxRounds(workout)}.`)}
              className="w-full"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Work (s)
            <NumberField
              label="Work seconds"
              value={workout.workS}
              inputMode="numeric"
              parse={(text) => {
                const n = parseWorkS(text);
                return n === 0 ? undefined : n;
              }}
              onCommit={(workS) => session.edit((w) => ({ ...w, workS }))}
              className="w-full"
            />
          </label>
          {!emom && (
            <label className="flex flex-col gap-1 text-sm">
              Rest (s)
              <NumberField
                label="Rest seconds"
                value={workout.restS}
                inputMode="numeric"
                parse={parseRestS}
                onCommit={(restS) => session.edit((w) => ({ ...w, restS }))}
                className="w-full"
              />
            </label>
          )}
        </div>
      </details>

      {!completed && (
        <div className={COLUMN}>
          <TimerPanel
            settings={{
              format: workout.format,
              workS: workout.workS,
              restS: workout.restS,
              rounds,
              exerciseCount: lineup.length,
            }}
            names={lineup.map(nameOf)}
            soundOn={soundOn}
            onSoundChange={setSoundOn}
            onPhase={followPhase}
            onTint={onTint}
            onStart={onTimerStart}
          />
        </div>
      )}

      <section aria-labelledby="round-heading" className={`${COLUMN} flex flex-col gap-3`}>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Previous round"
            className="btn btn-ghost btn-square min-h-11 min-w-11"
            disabled={current <= 1}
            onClick={() => setRound(current - 1)}
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
          <h2 id="round-heading" className="font-medium">
            Round {current}
            {!isWarmup && " · reps"}
          </h2>
          <button
            type="button"
            aria-label="Next round"
            className="btn btn-ghost btn-square min-h-11 min-w-11"
            disabled={current >= rounds}
            onClick={() => setRound(current + 1)}
          >
            <ChevronRight size={20} aria-hidden />
          </button>
        </div>

        {lineup.length === 0 ? (
          <p className="surface-panel p-4 text-sm text-muted">
            No exercises yet. Add the first one below.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {!isWarmup && (
              <li
                className="grid grid-cols-[1fr_5rem_5rem] gap-2 px-3 text-xs text-subtle"
                aria-hidden
              >
                <span>Exercise · last time</span>
                <span className="text-center">kg</span>
                <span className="text-center">Reps</span>
              </li>
            )}
            {lineup.map((exerciseId, position) => {
              const name = nameOf(exerciseId);
              const set = setAt(workout, current, position);
              const before = last.get(exerciseId);
              const lastReps = before?.reps.get(current) ?? null;
              return (
                <li
                  key={exerciseId}
                  id={`exercise-row-${position}`}
                  aria-current={
                    tint !== null && active?.round === current && active.position === position
                      ? "step"
                      : undefined
                  }
                  className={`surface-panel px-3 py-2 ${
                    tint !== null && active?.round === current && active.position === position
                      ? "ring-2 ring-accent"
                      : ""
                  }`}
                >
                  {isWarmup ? (
                    <div className="flex min-h-11 items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-medium">{name}</span>
                      {typeof set?.weightKg === "number" && (
                        <span className="shrink-0 text-sm text-muted tabular-nums">
                          {`${formatWeight(set.weightKg)} kg`}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-[1fr_5rem_5rem] items-center gap-2">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{name}</span>
                        <span className="text-xs text-subtle">
                          {before
                            ? `last ${lastReps ?? "–"}${
                                before.weightKg !== null
                                  ? ` · ${formatWeight(before.weightKg)} kg`
                                  : ""
                              }`
                            : "first time"}
                        </span>
                      </span>
                      <NumberField
                        label={`Weight ${name}, round ${current}`}
                        value={set?.weightKg ?? null}
                        inputMode="decimal"
                        parse={parseWeight}
                        format={formatWeight}
                        placeholder="–"
                        onCommit={(kg) => session.edit((w) => withWeight(w, current, position, kg))}
                      />
                      <NumberField
                        label={`Reps ${name}, round ${current}`}
                        value={set?.reps ?? null}
                        inputMode="numeric"
                        parse={parseReps}
                        placeholder={lastReps === null ? "" : String(lastReps)}
                        onCommit={(reps) =>
                          session.edit((w) => withReps(w, current, position, reps))
                        }
                      />
                    </div>
                  )}
                  {editing && (
                    <div className="mt-2 flex justify-end gap-1">
                      <button
                        type="button"
                        aria-label={`Move ${name} up`}
                        className="btn btn-ghost btn-square min-h-11 min-w-11"
                        disabled={position === 0}
                        onClick={() => session.edit((w) => moveExercise(w, position, -1))}
                      >
                        <ArrowUp size={18} aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${name} down`}
                        className="btn btn-ghost btn-square min-h-11 min-w-11"
                        disabled={position === lineup.length - 1}
                        onClick={() => session.edit((w) => moveExercise(w, position, 1))}
                      >
                        <ArrowDown size={18} aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${name}`}
                        className="btn btn-ghost btn-square min-h-11 min-w-11 text-error"
                        onClick={() => session.edit((w) => removeExercise(w, position))}
                      >
                        <Trash2 size={18} aria-hidden />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <ExercisePicker
          exercises={exercises}
          taken={lineup}
          onPick={(exercise) => session.edit((w) => addExercise(w, exercise.id))}
          onCreate={session.ensure}
          refusal={
            canAddExercise(workout)
              ? null
              : `Too many sets for another exercise. The limit is ${WORKOUT_SETS_MAX}.`
          }
        />
        <div className="flex flex-wrap justify-between gap-2">
          {lineup.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-11"
              aria-pressed={editing}
              onClick={() => setEditing((on) => !on)}
            >
              {editing ? "Done editing" : "Reorder or remove exercises"}
            </button>
          )}
          {!completed && (
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-11 text-error"
              onClick={() => setDiscarding(true)}
            >
              Discard session
            </button>
          )}
        </div>
      </section>

      {!completed && (
        <div className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 px-4 md:sticky md:bottom-4">
          <div className="mx-auto max-w-3xl">
            <button
              type="button"
              className="btn btn-primary min-h-12 w-full shadow-overlay"
              onClick={() => setFinishing(true)}
            >
              Finish training
            </button>
          </div>
        </div>
      )}

      <FinishSheet
        open={finishing}
        workout={workout}
        exercises={exercises}
        last={last}
        durationMin={durationMin}
        onComplete={finish}
        onClose={() => setFinishing(false)}
      />
      <DiscardSessionDialog
        open={discarding}
        name={workoutTitle(workout)}
        onDiscard={async () => {
          await session.discard();
          router.push("/training");
        }}
        onClose={() => setDiscarding(false)}
      />
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/training"
      className="flex min-h-11 items-center gap-1.5 self-start text-sm text-subtle outline-none! hover:text-base-content focus-visible:shadow-focus"
    >
      <ArrowLeft size={16} strokeWidth={1.8} aria-hidden />
      Training
    </Link>
  );
}

/** "draft saved" / "saving…" / "not saved — Retry" (the input stays as typed). */
function SaveState({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  if (status !== "error") return <span>{SAVE_TEXT[status]}</span>;
  return (
    <span role="alert" className="flex items-center gap-1.5 text-error">
      <CloudOff size={14} strokeWidth={2} aria-hidden />
      last change not saved
      <button type="button" className="btn btn-ghost btn-xs min-h-8 underline" onClick={onRetry}>
        Retry
      </button>
    </span>
  );
}
