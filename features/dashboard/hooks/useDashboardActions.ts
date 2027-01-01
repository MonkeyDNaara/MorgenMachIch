"use client";

import { useOptimisticMutation } from "@/hooks/useOptimisticMutation";
import { decideDashboardEntry, deleteDashboardEntry } from "@/lib/api/dashboard";
import { queryKeys } from "@/lib/api/queries";
import type { DashboardEntry, Decision } from "@/lib/types/dashboard";

/**
 * Accept, dismiss or undo an item (#427). Nothing changes on screen before the server has
 * answered: it may refuse (409), and a created task should never show up and vanish again.
 * Quick clicks on several items go out one after another.
 */
export const useDecideEntry = (onDecided: (entry: DashboardEntry) => void) =>
  useOptimisticMutation<{ id: string; decision: Decision }, DashboardEntry>({
    mutationFn: ({ id, decision }) => decideDashboardEntry(id, decision),
    queryKey: queryKeys.dashboard,
    invalidate: [queryKeys.tasks],
    onSuccess: onDecided,
    serial: true,
  });

/** Takes an important item off the dashboard. */
export const useRemoveEntry = (onRemoved: () => void) =>
  useOptimisticMutation<string, void>({
    mutationFn: deleteDashboardEntry,
    queryKey: queryKeys.dashboard,
    // Also for a decision still running: only the last change reloads, and it may need the tasks.
    invalidate: [queryKeys.tasks],
    onSuccess: onRemoved,
  });
