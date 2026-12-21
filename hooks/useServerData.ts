"use client";

import { useQuery } from "@tanstack/react-query";
import { getSettings, listLabels, listSeries, listTasks, queryKeys } from "@/lib/api/queries";
import { getDataCounts } from "@/lib/api/data";

/**
 * The server data every screen reads (#549). `data` stays on screen while offline or during a
 * refetch; `isPending` is only true before the first answer, `error` is an `ApiRequestError`.
 */
export const useTasks = () => useQuery({ queryKey: queryKeys.tasks, queryFn: () => listTasks() });

export const useLabels = () =>
  useQuery({ queryKey: queryKeys.labels, queryFn: () => listLabels() });

export const useSeries = () =>
  useQuery({ queryKey: queryKeys.series, queryFn: () => listSeries() });

export const useSettings = () =>
  useQuery({ queryKey: queryKeys.settings, queryFn: () => getSettings() });

/**
 * How many tasks, series and labels the account holds (Settings → Data, #553). No task,
 * series or label write updates this key, so it is read fresh every time a screen mounts —
 * import and delete-all decide on these numbers.
 */
export const useDataCounts = () =>
  useQuery({
    queryKey: queryKeys.dataCounts,
    queryFn: () => getDataCounts(),
    refetchOnMount: "always",
  });
