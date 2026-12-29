"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Dumbbell } from "lucide-react";
import type { Exercise, Workout } from "@/lib/types/training";
import EmptyState from "@/components/ui/EmptyState";
import LoadError from "@/components/ui/LoadError";
import PageHeader from "@/components/ui/PageHeader";
import { APP_LOCALE } from "@/lib/constants/locale";
import { exerciseNames, useTrainingHistory } from "@/features/training/hooks/useTrainings";
import ExerciseProgress from "@/features/stats/components/ExerciseProgress";
import PeriodBarChart from "@/features/stats/components/PeriodBarChart";
import PeriodSelect from "@/features/stats/components/PeriodSelect";
import {
  dayToDate,
  finishedSessions,
  formatMinutes,
  trainedExerciseIds,
  TRAINING_PERIODS,
  trainingPeriodStats,
  type TrainingPeriod,
  type TrainingWeek,
  withoutWarmups,
} from "@/features/stats/lib/trainingStats";

/** Bars for more weeks than this would be too thin on a phone. */
const MAX_BARS = 52;

const count = (n: number, word: string) =>
  `${n.toLocaleString(APP_LOCALE)} ${word}${n === 1 ? "" : "s"}`;

function Loading() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <div className="h-56 rounded-box surface-panel motion-safe:animate-pulse" />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {["duration", "sets", "reps"].map((card) => (
          <div key={card} className="h-36 rounded-box surface-panel motion-safe:animate-pulse" />
        ))}
      </div>
      <div className="h-72 rounded-box surface-panel motion-safe:animate-pulse" />
      <span className="sr-only">Loading training stats…</span>
    </div>
  );
}

type WeekCardProps = {
  title: string;
  value: string;
  average: string | null;
  weeks: TrainingWeek[];
  pick: (week: TrainingWeek) => number;
  formatValue: (value: number) => string;
};

/** One number of the period with its small bars per week. */
function WeekCard({ title, value, average, weeks, pick, formatValue }: WeekCardProps) {
  return (
    <section className="flex flex-col gap-3 surface-panel p-4">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        <p className="text-xs text-subtle">{average ?? "No average yet"}</p>
      </div>
      <PeriodBarChart
        compact
        unit="week"
        label={`${title} per week`}
        series={weeks.map((week) => ({ key: week.key, date: week.date, count: pick(week) }))}
        formatValue={formatValue}
      />
    </section>
  );
}

type TrainingStatsProps = { workouts: Workout[]; exercises: Exercise[] };

/** The numbers, once loaded and with at least one finished session. */
function TrainingStats({ workouts, exercises }: TrainingStatsProps) {
  const [period, setPeriod] = useState<TrainingPeriod>("12w");
  const finished = useMemo(() => finishedSessions(workouts), [workouts]);
  const exerciseIds = useMemo(() => trainedExerciseIds(withoutWarmups(finished)), [finished]);
  const now = new Date();
  const { sessions, weeks, totals, sessionsPerWeek, minutesPerSession } = trainingPeriodStats(
    finished,
    period,
    now,
  );
  const bars = weeks.slice(-MAX_BARS);
  const since = (period === "all" ? dayToDate(finished[0].date) : weeks[0].date).toLocaleDateString(
    APP_LOCALE,
    { day: "numeric", month: "short", year: "numeric" },
  );
  const perSession = (value: number) => (sessions.length ? value / sessions.length : null);
  const setsAverage = perSession(totals.sets);
  const repsAverage = perSession(totals.reps);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodSelect options={TRAINING_PERIODS} value={period} onChange={setPeriod} />
        <p className="text-xs text-subtle">Since {since}</p>
      </div>

      <section className="surface-panel p-4">
        <h2 className="text-sm font-semibold">Sessions per week</h2>
        <p className="mt-1 text-2xl font-semibold tabular-nums">
          {totals.sessions}
          <span className="ml-1.5 text-xs font-normal text-subtle">
            {totals.sessions === 1 ? "session" : "sessions"}
          </span>
        </p>
        <p className="mb-3 text-xs text-subtle">
          {sessionsPerWeek.toFixed(1)} per week
          {bars.length < weeks.length && ` · bars: last ${MAX_BARS} weeks`}
        </p>
        <PeriodBarChart
          key={period}
          unit="week"
          label="Sessions per week"
          series={bars.map((week) => ({ key: week.key, date: week.date, count: week.sessions }))}
          formatValue={(value) => count(value, "session")}
        />
      </section>

      <div key={`cards-${period}`} className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <WeekCard
          title="Duration"
          value={formatMinutes(totals.minutes)}
          average={
            minutesPerSession === null ? null : `${Math.round(minutesPerSession)} min per session`
          }
          weeks={bars}
          pick={(week) => week.minutes}
          formatValue={formatMinutes}
        />
        <WeekCard
          title="Sets"
          value={totals.sets.toLocaleString(APP_LOCALE)}
          average={setsAverage === null ? null : `${setsAverage.toFixed(1)} per session`}
          weeks={bars}
          pick={(week) => week.sets}
          formatValue={(value) => count(value, "set")}
        />
        <WeekCard
          title="Reps"
          value={totals.reps.toLocaleString(APP_LOCALE)}
          average={repsAverage === null ? null : `${Math.round(repsAverage)} per session`}
          weeks={bars}
          pick={(week) => week.reps}
          formatValue={(value) => count(value, "rep")}
        />
      </div>

      {exerciseIds.length > 0 && (
        <ExerciseProgress
          sessions={sessions}
          exerciseIds={exerciseIds}
          nameOf={exerciseNames(exercises)}
          onShowAll={period === "all" ? undefined : () => setPeriod("all")}
        />
      )}

      <p className="text-center text-xs text-faint">
        Only sets with reps count. Open sessions count once you finish them. Warm-ups only count for
        the duration.
      </p>
    </>
  );
}

type TrainingStatsViewProps = {
  /** Injected in tests; the page uses the browser's `fetch`. */
  fetchImpl?: typeof fetch;
};

/**
 * /stats/training (#574, owner only): sessions, duration, sets and reps per week and the progress
 * of an exercise, all for one period. Counts every finished session, also those of deleted
 * trainings, but of a warm-up only the minutes (#616); "Reset stats" is for the task stats only.
 */
export default function TrainingStatsView({ fetchImpl }: TrainingStatsViewProps) {
  const { state, reload } = useTrainingHistory(fetchImpl);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
      <PageHeader
        className="pt-2 pb-2"
        title="Stats / Training"
        meta="Built from the trainings you've finished."
      />
      {state.phase === "loading" && <Loading />}
      {state.phase === "error" && <LoadError message={state.error.message} onRetry={reload} />}
      {state.phase === "ready" &&
        (state.workouts.length === 0 ? (
          <div className="flex flex-col items-center surface-panel pb-8">
            <EmptyState
              icon={Dumbbell}
              title="No finished trainings yet."
              hint="Finish your first training and your progress shows up here."
            />
            <Link href="/training" className="btn min-h-11 btn-primary">
              Go to trainings
            </Link>
          </div>
        ) : (
          <TrainingStats workouts={state.workouts} exercises={state.exercises} />
        ))}
    </div>
  );
}
