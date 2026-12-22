"use client";

import { useCallback } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import type { TaskSeries } from "@/lib/types";
import { messageOf, offlineError } from "@/lib/api/client";
import { invalidateWhenSettled, queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import { createSeries, deleteSeries } from "@/lib/api/series";
import { formatRecurrenceRule } from "@/features/series/lib/formatRecurrenceRule";
import type { QuickAddResult } from "@/features/quick-add/lib/parseQuickAdd";
import { seriesFromQuickAdd } from "@/features/quick-add/lib/quickAddSeries";
import { useToast } from "@/components/ui/ToastProvider";
import { newLabelsNote, withNewLabels } from "@/features/quick-add/lib/newLabels";

/**
 * Creates the series a quick-add parse describes (#275) and confirms it
 * with a toast — "Series “Gym” · Every week on Mon, Thu" — whose Undo
 * deletes the series and every task it generated (right after creating
 * there are only open ones). Shared by the quick-add bars and the palette.
 * Resolves to null when the parse has no recurrence; rejects when saving
 * fails or the app is offline, so the caller can keep the typed text. New
 * labels from unknown `#tags` (#283) are created first and named in the toast.
 *
 * On the server since #551 (`POST /api/v1/series`, Undo = `DELETE …?occurrences=all`).
 * Waits for the server (#314 decision 5): the occurrences are generated there, so there
 * is nothing to show before it answers.
 */
export function useAddSeries(): (result: QuickAddResult) => Promise<TaskSeries | null> {
  const { notify } = useToast();
  const client = useQueryClient();
  return useCallback(
    async (result) => {
      if (!seriesFromQuickAdd(result)) return null;
      if (!onlineManager.isOnline()) throw offlineError();
      const refetch = (...keys: (readonly string[])[]) => {
        for (const queryKey of keys) invalidateWhenSettled(client, queryKey);
      };
      const { result: resolved, created } = await withNewLabels(result);
      if (created.length > 0) refetch(queryKeys.labels);
      const series = await createSeries(seriesFromQuickAdd(resolved)!).catch((error: unknown) => {
        refetchAfterTimeout(client, error, queryKeys.tasks, queryKeys.series);
        throw error;
      });
      refetch(queryKeys.tasks, queryKeys.series);
      const rule = formatRecurrenceRule(series.recurrence);
      notify(`Series “${series.title}” · ${rule}${newLabelsNote(created)}`, {
        action: {
          label: "Undo",
          onAction: () =>
            deleteSeries(series.id, "all").then(
              () => refetch(queryKeys.tasks, queryKeys.series),
              (error: unknown) => {
                notify(messageOf(error, `Couldn't undo “${series.title}”.`));
                refetchAfterTimeout(client, error, queryKeys.tasks, queryKeys.series);
              },
            ),
        },
      });
      return series;
    },
    [notify, client],
  );
}
