"use client";

import { Pause, Play, Repeat } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { Label, TaskSeries } from "@/lib/types";
import { queryKeys } from "@/lib/api/queries";
import { patchSeries } from "@/lib/api/series";
import { useOptimisticMutation } from "@/hooks/useOptimisticMutation";
import { formatRecurrenceRule } from "@/features/series/lib/formatRecurrenceRule";
import LabelChip from "@/features/labels/components/LabelChip";
import { PRIORITY_DOT_COLORS } from "@/lib/constants/priorityColors";
import { useSeriesDrawer } from "@/features/series/components/SeriesDrawerProvider";

type SeriesRowProps = {
  series: TaskSeries;
  labels: Label[];
};

const MAX_VISIBLE_LABELS = 2;

/**
 * One row per recurring series in the /tasks "Recurring" section (#62)
 * — a template, not a generated occurrence, so there's no status circle
 * or skip action here, just the series' own info and a pause/resume
 * toggle. Clicking the title/recurrence area opens the series-edit
 * drawer (#63); the pause/resume button is a separate quick action.
 *
 * Same container-query layout as TaskCard (#537): from `@sm` up one row;
 * narrower, labels and the pause button move into a row under the title,
 * which shows up to two lines and its full text on hover.
 *
 * Pause / resume waits for the server (#552): the button is disabled while
 * the request runs, a refused change shows a toast, and the tasks are
 * refetched afterwards (resuming tops up the missing occurrences).
 */
export default function SeriesRow({ series, labels }: SeriesRowProps) {
  const { openSeriesDrawer } = useSeriesDrawer();
  const paused = !series.active;
  // Same priority ring as the task card's status circle (#237); none or paused stays neutral.
  const ringColor = paused ? null : PRIORITY_DOT_COLORS[series.priority];
  const seriesLabels = labels.filter((label) => series.labelIds.includes(label.id));
  const visibleLabels = seriesLabels.slice(0, MAX_VISIBLE_LABELS);
  const overflowCount = seriesLabels.length - visibleLabels.length;

  const client = useQueryClient();
  const toggle = useOptimisticMutation({
    mutationFn: (active: boolean) => patchSeries(series.id, { active }),
    queryKey: queryKeys.series,
    invalidate: [queryKeys.tasks],
    errorMessage: (active) =>
      `Couldn't ${active ? "resume" : "pause"} “${series.title}” — try again.`,
    onSuccess: (saved) =>
      client.setQueryData<TaskSeries[]>(queryKeys.series, (list) =>
        list?.map((item) => (item.id === saved.id ? saved : item)),
      ),
  });
  const actionLabel = paused ? "Resume series" : "Pause series";

  return (
    <div className="@container w-full">
      <div
        className={`flex w-full items-start gap-3 rounded-box border p-3 transition-colors ${
          paused ? "border-line bg-transparent" : "surface-raised border-transparent"
        } @sm:items-center`}
      >
        <span
          aria-hidden
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-base-content/30 surface-sunken text-subtle"
          style={ringColor ? { borderColor: ringColor } : undefined}
        >
          <Repeat size={12} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2 @sm:flex-row @sm:items-center @sm:gap-3">
          <button
            type="button"
            onClick={() => openSeriesDrawer(series.id)}
            className="min-w-0 flex-1 cursor-pointer text-left outline-none!"
          >
            <span
              title={series.title}
              className={`line-clamp-2 text-body font-medium break-words ${paused ? "text-subtle" : ""}`}
            >
              {series.title}
            </span>
            <span className="mt-1 block font-mono text-meta text-subtle">
              {formatRecurrenceRule(series.recurrence)}
              {paused ? " · paused" : ""}
            </span>
          </button>
          <div className="flex items-center gap-1.5 @sm:ml-auto @sm:flex-shrink-0">
            {seriesLabels.length > 0 && (
              <div className="flex items-center gap-1.5">
                {visibleLabels.map((label) => (
                  <LabelChip key={label.id} name={label.name} color={label.color} size="sm" />
                ))}
                {overflowCount > 0 && (
                  <span className="inline-flex items-center rounded-full bg-line-strong px-2 py-0.5 text-[10px] font-medium text-muted">
                    +{overflowCount}
                  </span>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => toggle.mutate(paused)}
              disabled={toggle.isPending}
              aria-busy={toggle.isPending || undefined}
              aria-label={actionLabel}
              title={actionLabel}
              className="ml-auto flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-faint outline-none! transition-colors hover:bg-line-strong hover:text-base-content/70 disabled:cursor-default disabled:opacity-40"
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
