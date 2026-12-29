import type { Workout, WorkoutSet } from "@/lib/types/training";
import { APP_LOCALE } from "@/lib/constants/locale";
import { isBetterSet } from "@/lib/domain/bestSet";
import { toLocalDateKey } from "@/lib/date/planDateOptions";
import { totals } from "@/features/training/lib/sessionModel";
import { addLocalDays, startOfLocalWeek } from "@/features/stats/lib/stats";

/**
 * Pure numbers behind /stats/training (#574). Every finished session counts, also those of a
 * deleted training; of a session only the sets with reps entered count. Of a warm-up only the
 * minutes count (#616).
 */

export type TrainingPeriod = "4w" | "12w" | "all";

/** The options of the period switch, shared by /stats/training and the dashboard card (#434). */
export const TRAINING_PERIODS = [
  { value: "4w", label: "4 weeks" },
  { value: "12w", label: "12 weeks" },
  { value: "all", label: "All" },
] as const;

const PERIOD_WEEKS = { "4w": 4, "12w": 12 } as const;

/** A stored day (`YYYY-MM-DD`) as local midnight, without a time zone shift. */
export function dayToDate(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

const byDay = (a: Workout, b: Workout) =>
  a.date.localeCompare(b.date) || (a.completedAt ?? "").localeCompare(b.completedAt ?? "");

/** The finished sessions, oldest first. */
export function finishedSessions(workouts: Workout[]): Workout[] {
  return workouts.filter((workout) => workout.status === "completed").sort(byDay);
}

/** The sessions that count for progress: all but the warm-ups (#616). */
export function withoutWarmups(sessions: Workout[]): Workout[] {
  return sessions.filter((session) => !session.isWarmup);
}

export type TrainingWeek = {
  key: string;
  /** The week's Monday. */
  date: Date;
  sessions: number;
  minutes: number;
  sets: number;
  reps: number;
};

/** The Mondays of the period, oldest first; "all" starts with the week of the first session. */
function periodMondays(sessions: Workout[], period: TrainingPeriod, now: Date): Date[] {
  const thisWeek = startOfLocalWeek(now);
  const mondays = [thisWeek];
  if (period === "all") {
    const first = sessions.length ? startOfLocalWeek(dayToDate(sessions[0].date)) : thisWeek;
    while (mondays[0] > first) mondays.unshift(addLocalDays(mondays[0], -7));
  } else {
    while (mondays.length < PERIOD_WEEKS[period]) mondays.unshift(addLocalDays(mondays[0], -7));
  }
  return mondays;
}

export type TrainingPeriodStats = {
  /** The period's sessions without warm-ups, oldest first. */
  sessions: Workout[];
  weeks: TrainingWeek[];
  totals: Omit<TrainingWeek, "key" | "date">;
  /** Average per week since the first session ever, so a new start isn't watered down. */
  sessionsPerWeek: number;
  /** Average of the sessions with a duration, without warm-ups; `null` when none has one. */
  minutesPerSession: number | null;
};

/** Everything the page shows for a period. `finished` comes from `finishedSessions`. */
export function trainingPeriodStats(
  finished: Workout[],
  period: TrainingPeriod,
  now: Date,
): TrainingPeriodStats {
  const mondays = periodMondays(finished, period, now);
  const from = toLocalDateKey(mondays[0]);
  const inPeriod = finished.filter((session) => session.date >= from);
  const sessions = withoutWarmups(inPeriod);
  const weeks = mondays.map((date) => ({
    key: toLocalDateKey(date),
    date,
    sessions: 0,
    minutes: 0,
    sets: 0,
    reps: 0,
  }));
  const weekByKey = new Map(weeks.map((week) => [week.key, week]));
  for (const session of inPeriod) {
    const key = toLocalDateKey(startOfLocalWeek(dayToDate(session.date)));
    // A day after this week (finished in another time zone) counts for the newest week.
    const week = weekByKey.get(key) ?? weeks[weeks.length - 1];
    week.minutes += session.durationMin ?? 0;
    if (session.isWarmup) continue;
    const { sets, reps } = totals(session);
    week.sessions += 1;
    week.sets += sets;
    week.reps += reps;
  }

  const total = (pick: (week: TrainingWeek) => number) =>
    weeks.reduce((sum, week) => sum + pick(week), 0);
  const timed = sessions.flatMap(({ durationMin }) => (durationMin === null ? [] : [durationMin]));
  const sinceFirst = periodMondays(withoutWarmups(finished), "all", now).length;
  return {
    sessions,
    weeks,
    totals: {
      sessions: sessions.length,
      minutes: total((week) => week.minutes),
      sets: total((week) => week.sets),
      reps: total((week) => week.reps),
    },
    sessionsPerWeek: sessions.length / Math.min(weeks.length, sinceFirst),
    minutesPerSession:
      timed.length === 0 ? null : timed.reduce((sum, minutes) => sum + minutes, 0) / timed.length,
  };
}

const isDone = (set: WorkoutSet) => set.reps !== null;

/** The ids of every exercise with reps entered, the most recently trained one first. */
export function trainedExerciseIds(finished: Workout[]): string[] {
  const ids = new Set<string>();
  for (const session of [...finished].reverse()) {
    const sets = session.sets
      .filter(isDone)
      .sort((a, b) => a.round - b.round || a.position - b.position);
    for (const set of sets) ids.add(set.exerciseId);
  }
  return [...ids];
}

export type ExercisePoint = { session: Workout; weightKg: number | null; reps: number };

/** The best set of each session with the exercise, in the order of `sessions` (#574). */
export function exerciseProgress(sessions: Workout[], exerciseId: string): ExercisePoint[] {
  return sessions.flatMap((session) => {
    let best: WorkoutSet | null = null;
    for (const set of session.sets) {
      if (set.exerciseId !== exerciseId || !isDone(set)) continue;
      if (best === null || isBetterSet(set, best)) best = set;
    }
    return best === null || best.reps === null
      ? []
      : [{ session, weightKg: best.weightKg, reps: best.reps }];
  });
}

/** "8 Dec", with the year when it isn't the current one: "8 Dec 2025". */
export function formatShortDate(date: Date, now: Date): string {
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString(APP_LOCALE, { day: "numeric", month: "short", year });
}

/**
 * Up to `parts` + 1 evenly spread days from `first` to `last`, both included, for a time axis.
 * Whole days, so a label always sits at the day it names; fewer when the range is short.
 */
export function axisDays(first: Date, last: Date, parts: number): Date[] {
  const days = Math.round((last.getTime() - first.getTime()) / 86_400_000);
  const count = Math.min(parts, days);
  if (count === 0) return [first];
  return Array.from({ length: count + 1 }, (_, i) =>
    addLocalDays(first, Math.round((days * i) / count)),
  );
}

/** `895` → "14 h 55 min", `45` → "45 min", `120` → "2 h". */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
