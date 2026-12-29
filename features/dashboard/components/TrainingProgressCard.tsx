"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Dumbbell, Play } from "lucide-react";
import type { Exercise, Training, Workout } from "@/lib/types/training";
import EmptyState from "@/components/ui/EmptyState";
import LoadError from "@/components/ui/LoadError";
import { APP_LOCALE } from "@/lib/constants/locale";
import DashboardCard from "@/features/dashboard/components/DashboardCard";
import {
  changeText,
  formatAmount,
  progressPoints,
  trainingOptions,
  type ProgressPoint,
  type ProgressView,
} from "@/features/dashboard/lib/trainingProgress";
import ExerciseChart, { type ChartLine } from "@/features/stats/components/ExerciseChart";
import PeriodSelect from "@/features/stats/components/PeriodSelect";
import {
  dayToDate,
  finishedSessions,
  trainedExerciseIds,
  TRAINING_PERIODS,
  trainingPeriodStats,
  type TrainingPeriod,
  withoutWarmups,
} from "@/features/stats/lib/trainingStats";
import { exerciseNames, useTrainingOverview } from "@/features/training/hooks/useTrainings";
import { formatWeight } from "@/features/training/lib/numberInput";
import { formatDay, workoutTitle } from "@/features/training/lib/trainingSummary";

const ALL = "all";
const TRAINING = "training:";
const EXERCISE = "exercise:";

/** The dropdown's value as a view. */
function viewOf(value: string): ProgressView {
  if (value.startsWith(TRAINING)) return { kind: "training", key: value.slice(TRAINING.length) };
  if (value.startsWith(EXERCISE)) return { kind: "exercise", id: value.slice(EXERCISE.length) };
  return { kind: "all" };
}

/** Start leads to the trainings, Continue straight into the one open session. */
function StartLink({ trainings }: { trainings: Training[] }) {
  const open = trainings.filter((training) => training.openWorkoutId !== null);
  const href = open.length === 1 ? `/training/${open[0].openWorkoutId}` : "/training";
  return (
    <Link href={href} className="btn btn-primary min-h-11 gap-2">
      <Play size={18} strokeWidth={1.8} aria-hidden />
      {open.length > 0 ? "Continue" : "Start"}
    </Link>
  );
}

/** "Last: Mon 21 Dec · Legs · 29 min", or which training is still open. */
function statusText(trainings: Training[], last: Workout | undefined): string {
  const open = trainings.filter((training) => training.openWorkoutId !== null);
  if (open.length > 0) return `${open.map(({ name }) => name).join(", ")} · not finished yet`;
  if (!last) return "";
  const parts = [formatDay(last.date), workoutTitle(last)];
  if (last.durationMin !== null) parts.push(`${last.durationMin} min`);
  return `Last: ${parts.join(" · ")}`;
}

type ValueProps = {
  name: string;
  /** The entered values, oldest first, at least one. */
  values: number[];
  /** Shown instead of a change when there is only one value. */
  onlyText?: string;
  view: ProgressView;
  unit?: string;
  dashed?: boolean;
};

/** The newest value with its change in the period; the line sample makes it the legend too. */
function Value({
  name,
  values,
  onlyText = "Only session in this period",
  view,
  unit = "",
  dashed = false,
}: ValueProps) {
  return (
    <div>
      <p className="flex items-center gap-2 text-xs text-subtle">
        <span
          aria-hidden
          className={`w-5 border-t-2 ${dashed ? "border-dashed border-base-content/70" : "border-accent"}`}
        />
        {name}
      </p>
      <p className="font-mono text-xl font-semibold tabular-nums">
        {formatAmount(values[values.length - 1], view)}
        {unit}
      </p>
      <p className="text-xs text-subtle">
        {values.length === 1 ? onlyText : changeText(values, view, unit)}
      </p>
    </div>
  );
}

/** Both values and the chart; without any weight only the reps. */
function Progress({ points, view }: { points: ProgressPoint[]; view: ProgressView }) {
  const weights = points.map((point) => point.weightKg);
  const reps = points.map((point) => point.reps);
  const entered = weights.filter((kg) => kg !== null);
  const weighted = entered.some((kg) => kg > 0);
  const average = view.kind === "exercise";
  const names = average
    ? { weight: "Weight, avg per round", reps: "Reps, avg per round" }
    : { weight: "Total weight", reps: "Total reps" };

  const weightText = (kg: number | null) =>
    kg === null ? "No weight" : `${formatAmount(kg, view)} kg`;
  const describe = (point: ProgressPoint) =>
    [
      ...(weighted ? [weightText(point.weightKg)] : []),
      `${formatAmount(point.reps, view)} reps`,
      workoutTitle(point.session),
      formatDay(point.session.date),
    ].join(" · ");
  const weightLine: ChartLine = {
    values: weights,
    formatTick: (value) => `${formatWeight(value)} kg`,
    minStep: average ? 0.5 : 1,
  };
  const repsLine: ChartLine = {
    values: reps,
    formatTick: formatWeight,
    minStep: 1,
    dashed: true,
  };

  return (
    <>
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        {weighted && (
          <Value
            name={names.weight}
            values={entered}
            onlyText={points.length > 1 ? "Only session with weight" : undefined}
            view={view}
            unit=" kg"
          />
        )}
        <Value name={names.reps} values={reps} view={view} dashed />
      </div>
      <ExerciseChart
        points={points.map((point) => ({
          key: point.session.id,
          date: dayToDate(point.session.date),
          description: describe(point),
        }))}
        lines={weighted ? [weightLine, repsLine] : [repsLine]}
        label={`${weighted ? `${names.weight} and ${names.reps.toLowerCase()}` : names.reps}, by session`}
      />
    </>
  );
}

type HistoryProps = { finished: Workout[]; exercises: Exercise[] };

/** Dropdown, period switch and what they select. */
function History({ finished, exercises }: HistoryProps) {
  const [selected, setSelected] = useState(ALL);
  const [period, setPeriod] = useState<TrainingPeriod>("12w");
  const nameOf = exerciseNames(exercises);
  const view = viewOf(selected);
  const { sessions } = trainingPeriodStats(finished, period, new Date());
  const points = progressPoints(sessions, view);
  const exerciseOptions = trainedExerciseIds(finished)
    .map((id) => ({ id, name: nameOf(id) }))
    .sort((a, b) => a.name.localeCompare(b.name, APP_LOCALE));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          aria-label="Show progress of"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
          className="select min-h-11 w-full text-base sm:w-64"
        >
          <option value={ALL}>All trainings</option>
          <optgroup label="Trainings">
            {trainingOptions(finished).map(({ key, name }) => (
              <option key={key} value={`${TRAINING}${key}`}>
                {name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Exercises">
            {exerciseOptions.map(({ id, name }) => (
              <option key={id} value={`${EXERCISE}${id}`}>
                {name}
              </option>
            ))}
          </optgroup>
        </select>
        <PeriodSelect options={TRAINING_PERIODS} value={period} onChange={setPeriod} />
      </div>
      {points.length === 0 ? (
        <EmptyState compact icon={Dumbbell} title="Not trained in this period." />
      ) : (
        <Progress key={`${selected}-${period}`} points={points} view={view} />
      )}
    </>
  );
}

type TrainingProgressCardProps = {
  /** Injected in tests; the page uses the browser's `fetch`. */
  fetchImpl?: typeof fetch;
};

/**
 * Dashboard card "Training" (#434), a full-width row: weight and reps per session as two lines —
 * of all trainings, one training or one exercise, never of warm-ups (#616) — and the way into the
 * next session. Only mounted for the owner (the server page decides). A failed load stays inside
 * the card.
 */
export default function TrainingProgressCard({ fetchImpl }: TrainingProgressCardProps) {
  const { state, reload } = useTrainingOverview(fetchImpl);
  const workouts = state.phase === "ready" ? state.workouts : undefined;
  const finished = useMemo(() => withoutWarmups(finishedSessions(workouts ?? [])), [workouts]);

  return (
    <DashboardCard
      title="Training"
      meta={
        <Link href="/stats/training" className="text-accent hover:underline">
          Stats →
        </Link>
      }
    >
      {state.phase === "loading" && (
        <div role="status" className="min-h-80">
          <span className="sr-only">Loading training progress…</span>
        </div>
      )}
      {state.phase === "error" && (
        <LoadError compact message={state.error.message} onRetry={reload} />
      )}
      {state.phase === "ready" &&
        (state.trainings.length === 0 && finished.length === 0 ? (
          <div className="flex flex-col items-center">
            <EmptyState compact icon={Dumbbell} title="No trainings yet." />
            <Link href="/training" className="btn btn-primary min-h-11">
              Go to trainings
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {trainedExerciseIds(finished).length === 0 ? (
              <EmptyState
                compact
                icon={Dumbbell}
                title="No finished trainings yet."
                hint="Finish your first training and your progress shows up here."
              />
            ) : (
              <History finished={finished} exercises={state.exercises} />
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">
                {statusText(state.trainings, finished[finished.length - 1])}
              </p>
              <div className="ml-auto">
                <StartLink trainings={state.trainings} />
              </div>
            </div>
          </div>
        ))}
    </DashboardCard>
  );
}
