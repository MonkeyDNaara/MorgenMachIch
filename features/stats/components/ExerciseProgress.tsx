"use client";

import { useId, useState } from "react";
import { Dumbbell } from "lucide-react";
import type { Workout } from "@/lib/types/training";
import EmptyState from "@/components/ui/EmptyState";
import { APP_LOCALE } from "@/lib/constants/locale";
import { formatWeight } from "@/features/training/lib/numberInput";
import { formatDay, workoutTitle } from "@/features/training/lib/trainingSummary";
import ExerciseChart from "@/features/stats/components/ExerciseChart";
import {
  dayToDate,
  exerciseProgress,
  formatShortDate,
  type ExercisePoint,
} from "@/features/stats/lib/trainingStats";

const FIRST_ROWS = 5;

type ExerciseProgressProps = {
  /** The sessions of the chosen period, oldest first. */
  sessions: Workout[];
  /** Every trained exercise, the most recent one first (= the default). */
  exerciseIds: string[];
  nameOf: (id: string) => string;
  /** Switches the page to "All"; absent when it already shows everything. */
  onShowAll?: () => void;
};

const repsText = (reps: number) => `${reps} ${reps === 1 ? "rep" : "reps"}`;
const shortDate = (day: string) => formatShortDate(dayToDate(day), new Date());

/** "Tue 08 Dec"; an older year is named instead of the weekday. */
const dayText = (day: string) =>
  dayToDate(day).getFullYear() === new Date().getFullYear() ? formatDay(day) : shortDate(day);

/** "+4 kg since 14 Oct", or that nothing changed. */
function changeText(points: ExercisePoint[], weighted: boolean): string {
  const [first] = points;
  const newest = points[points.length - 1];
  if (points.length === 1) return `Only session: ${shortDate(first.session.date)}`;
  const since = shortDate(first.session.date);
  const change = weighted
    ? Math.round(((newest.weightKg ?? 0) - (first.weightKg ?? 0)) * 100) / 100
    : newest.reps - first.reps;
  if (change === 0) return `Same ${weighted ? "weight" : "reps"} as on ${since}`;
  const amount = Math.abs(change);
  return `${change > 0 ? "+" : "−"}${weighted ? `${formatWeight(amount)} kg` : repsText(amount)} since ${since}`;
}

/** The values behind the chart, newest first; the first few until "Show all". */
function ValueTable({ points, weighted }: { points: ExercisePoint[]; weighted: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const rows = [...points].reverse();
  const visible = showAll ? rows : rows.slice(0, FIRST_ROWS);
  const cell = "border-t border-line py-2";
  const number = "pr-4 text-right tabular-nums";

  return (
    <div>
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Best set of each session, newest first</caption>
        <thead>
          <tr className="text-left text-xs text-subtle">
            <th scope="col" className="py-1 font-normal">
              Date
            </th>
            {weighted && (
              <th scope="col" className={`py-1 font-normal ${number}`}>
                Weight
              </th>
            )}
            <th scope="col" className={`py-1 font-normal ${number}`}>
              Reps
            </th>
            <th scope="col" className="py-1 font-normal">
              Training
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map(({ session, weightKg, reps }) => (
            <tr key={session.id}>
              <td className={cell}>{shortDate(session.date)}</td>
              {weighted && (
                <td className={`${cell} ${number}`}>
                  {weightKg === null ? "–" : `${formatWeight(weightKg)} kg`}
                </td>
              )}
              <td className={`${cell} ${number}`}>{reps}</td>
              <td className={`${cell} truncate text-muted`}>{workoutTitle(session)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > FIRST_ROWS && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
          className="min-h-11 cursor-pointer text-sm text-accent hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

/**
 * The progress of one exercise (#574): the best set of each session as a line over time — the
 * weight, or the reps for an exercise without weight — with the values as a table below.
 */
export default function ExerciseProgress({
  sessions,
  exerciseIds,
  nameOf,
  onShowAll,
}: ExerciseProgressProps) {
  const headingId = useId();
  const [exerciseId, setExerciseId] = useState(exerciseIds[0]);
  const name = nameOf(exerciseId);
  const points = exerciseProgress(sessions, exerciseId);
  const weighted = points.some((point) => (point.weightKg ?? 0) > 0);
  const describe = ({ session, weightKg, reps }: ExercisePoint) =>
    `${weighted ? `${formatWeight(weightKg ?? 0)} kg × ${reps}` : repsText(reps)} · ${dayText(session.date)}`;
  const newest = points[points.length - 1];

  return (
    <section className="flex flex-col gap-4 surface-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-sm font-semibold">
            Exercise progress
          </h2>
          <p className="text-xs text-subtle">Best set of each session</p>
        </div>
        <select
          aria-labelledby={headingId}
          value={exerciseId}
          onChange={(event) => setExerciseId(event.target.value)}
          className="select min-h-11 w-full text-base sm:w-64"
        >
          {[...exerciseIds]
            .sort((a, b) => nameOf(a).localeCompare(nameOf(b), APP_LOCALE))
            .map((id) => (
              <option key={id} value={id}>
                {nameOf(id)}
              </option>
            ))}
        </select>
      </div>

      {newest === undefined ? (
        <div className="flex flex-col items-center">
          <EmptyState
            icon={Dumbbell}
            title="Not trained in this period."
            hint={`Your earlier sessions with ${name} are still there.`}
          />
          {onShowAll && (
            <button type="button" onClick={onShowAll} className="btn min-h-11 btn-outline btn-sm">
              Show all time
            </button>
          )}
        </div>
      ) : (
        <>
          <div>
            <p className="text-2xl font-semibold tabular-nums">
              {weighted ? `${formatWeight(newest.weightKg ?? 0)} kg` : newest.reps}
              <span className="ml-1.5 text-xs font-normal text-subtle">
                {weighted ? `× ${repsText(newest.reps)}` : newest.reps === 1 ? "rep" : "reps"}
              </span>
            </p>
            <p className="text-xs text-subtle">{changeText(points, weighted)}</p>
          </div>
          <ExerciseChart
            key={`${exerciseId}-${points.length}`}
            points={points.map((point) => ({
              key: point.session.id,
              date: dayToDate(point.session.date),
              description: describe(point),
            }))}
            lines={[
              {
                values: points.map((point) => (weighted ? (point.weightKg ?? 0) : point.reps)),
                formatTick: (value) => (weighted ? `${formatWeight(value)} kg` : String(value)),
                minStep: weighted ? 0.5 : 1,
              },
            ]}
            label={`${name}, best set of each session`}
          />
          <ValueTable
            key={`table-${exerciseId}-${points.length}`}
            points={points}
            weighted={weighted}
          />
        </>
      )}
    </section>
  );
}
