import { APP_LOCALE } from "@/lib/constants/locale";
import { formatTime } from "@/features/tasks/lib/formatDueDate";
import { isSameLocalDay } from "@/features/tasks/lib/isDueToday";
import type { ManagerStatus } from "@/lib/types/manager";

/** Pure logic of the status line in the Manager widget (#632). */

export type ScheduledRun = ManagerStatus["runs"][number];

const KIND_LABEL: Record<ScheduledRun["kind"], string> = {
  "check-in": "Check-in",
  "job-search": "Job search",
  "learning-sync": "Learning sync",
  "portfolio-sync": "Portfolio sync",
  suggestions: "Suggestions",
};

/** "08:12", with the day when it wasn't today: "Fri 9 Oct, 08:12". */
export function whenLabel(iso: string, now: Date): string {
  if (isSameLocalDay(iso, now)) return formatTime(iso);
  const day = new Date(iso).toLocaleDateString(APP_LOCALE, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `${day}, ${formatTime(iso)}`;
}

/** The newest suggestions run. */
export const suggestionsRun = (status: ManagerStatus | undefined): ScheduledRun | undefined =>
  status?.runs.find((run) => run.kind === "suggestions");

const describeRun = (run: ScheduledRun, now: Date): string =>
  `${KIND_LABEL[run.kind]}, ${whenLabel(run.finishedAt ?? run.startedAt, now)}`;

/**
 * What the scheduled runs did: the newest one that has ended, and every kind whose newest run
 * failed. A failed job search stays visible after the next check-in, until a job search works again.
 */
export function runSummary(
  status: ManagerStatus,
  now: Date,
): { lastOk: string | null; failed: string[] } {
  const ended = status.runs
    .filter((run) => run.ok !== null)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return {
    lastOk: ended[0]?.ok ? describeRun(ended[0], now) : null,
    failed: ended.filter((run) => !run.ok).map((run) => describeRun(run, now)),
  };
}
