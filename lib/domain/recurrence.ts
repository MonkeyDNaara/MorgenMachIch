import type { RecurrenceRule, TaskSeries } from "@/lib/types";
import { parseDateOnly } from "@/lib/date/parseDateOnly";

/** How far ahead occurrences are kept generated, from whenever generation
 * runs (in the browser: every app load; on the server: once per local day,
 * #312). Regenerated rather than tracked with a persistent cursor —
 * self-healing if the app isn't opened for a while, at the cost of not
 * backfilling occurrences for days that passed while it was closed
 * (deliberate: nobody wants 14 "overdue" daily-task instances appearing
 * after a week away). */
export const GENERATION_HORIZON_DAYS = 60;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** The Monday on/before `date` — weeks are Mon-Sun throughout the app
 * (see upcomingWeekDays/monthGrid), so weekly interval counting uses
 * the same week boundary rather than a rolling 7-day window from the
 * series' start date. */
function mondayOf(date: Date): Date {
  const offset = (date.getDay() + 6) % 7; // Mon=0..Sun=6
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset);
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** True if `date` matches the monthly-specific part of the rule
 * (day-of-month or nth-weekday), ignoring the interval — that's checked
 * separately in matchesRule so both monthly modes share one interval
 * check. */
function matchesMonthlyPattern(date: Date, rule: RecurrenceRule): boolean {
  if (rule.monthlyMode === "dayOfMonth") {
    return date.getDate() === rule.dayOfMonth;
  }
  if (rule.monthlyMode === "nthWeekday" && rule.nthWeekday) {
    if (date.getDay() !== rule.nthWeekday.weekday) return false;
    if (rule.nthWeekday.n === -1) {
      // "Last": true if adding a week rolls into next month.
      const nextWeek = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7);
      return nextWeek.getMonth() !== date.getMonth();
    }
    const occurrence = Math.floor((date.getDate() - 1) / 7) + 1; // 1st..5th occurrence of this weekday
    return occurrence === rule.nthWeekday.n;
  }
  return false;
}

/**
 * True if `date` is an occurrence of `rule` anchored at `startDate` (day
 * zero of the series — the interval count for every frequency is
 * relative to it, so "every 2 weeks" or "every 3 months" lines up with
 * when the series actually started).
 */
function matchesRule(date: Date, startDate: Date, rule: RecurrenceRule): boolean {
  if (rule.frequency === "daily") {
    return daysBetween(startOfDay(startDate), date) % rule.interval === 0;
  }
  if (rule.frequency === "weekly") {
    if (!rule.daysOfWeek?.includes(date.getDay())) return false;
    const weeksSinceStart = Math.round(daysBetween(mondayOf(startDate), mondayOf(date)) / 7);
    return weeksSinceStart % rule.interval === 0;
  }
  // monthly
  if (!matchesMonthlyPattern(date, rule)) return false;
  const monthsSinceStart =
    (date.getFullYear() - startDate.getFullYear()) * 12 + (date.getMonth() - startDate.getMonth());
  return monthsSinceStart % rule.interval === 0;
}

/**
 * Every occurrence date for `rule`, anchored at `startDate`, strictly
 * after `from` and up to (and including) `horizon` — or the rule's own
 * `endDate`, whichever is sooner.
 *
 * Walks day by day rather than computing a closed-form "next date" —
 * the horizon is only ~60 days (GENERATION_HORIZON_DAYS), so a plain
 * loop is far simpler to get right across three different frequencies
 * than interval arithmetic, and just as fast at this scale. The walk
 * starts at the first day of the window (the day after `from`, or
 * `startDate` if that is later); `startDate` stays the anchor the
 * intervals are counted from.
 */
export function occurrencesBetween(
  rule: RecurrenceRule,
  startDate: Date,
  from: Date,
  horizon: Date,
): Date[] {
  const cutoff = rule.endDate ? startOfDay(parseDateOnly(rule.endDate)) : null;
  const effectiveHorizon = cutoff && cutoff < horizon ? cutoff : horizon;
  const startDay = startOfDay(startDate);
  const firstDay = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1);

  const results: Date[] = [];
  const cursor = startDay > firstDay ? startDay : firstDay;
  while (cursor <= effectiveHorizon) {
    if (matchesRule(cursor, startDate, rule)) {
      results.push(new Date(cursor));
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return results;
}

/**
 * Sensible defaults for the monthly-mode fields when a rule first
 * switches to "monthly", derived from the task's due date: dayOfMonth
 * defaults to that date's day-of-month, nthWeekday to which occurrence
 * of that weekday it is (defaulting to "Last" if it happens to be the
 * final one that month) — the same heuristic calendar apps use.
 */
export function computeMonthlyDefaults(dueDateIso: string): {
  dayOfMonth: number;
  nthWeekday: { n: number; weekday: number };
} {
  const date = new Date(dueDateIso);
  const dayOfMonth = date.getDate();
  const weekday = date.getDay();
  const occurrence = Math.floor((dayOfMonth - 1) / 7) + 1;
  const nextWeek = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7);
  const n = nextWeek.getMonth() !== date.getMonth() ? -1 : occurrence;
  return { dayOfMonth, nthWeekday: { n, weekday } };
}

/**
 * The `dueDate` ISO string for one occurrence of `series` on local day
 * `day`: the series' time of day (or local midnight when all-day) on
 * that date. Shared by the occurrence generator (real rows, #60) and
 * the calendar's projected occurrences (#168) so both always agree on
 * what "the 15th at 09:00" means.
 */
export function occurrenceDueIso(
  series: Pick<TaskSeries, "startDate" | "allDay">,
  day: Date,
): string {
  const start = new Date(series.startDate);
  const hours = series.allDay ? 0 : start.getHours();
  const minutes = series.allDay ? 0 : start.getMinutes();
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes).toISOString();
}
