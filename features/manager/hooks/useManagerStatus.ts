"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/api/client";
import { getManagerStatus, startSuggestions } from "@/lib/api/manager";
import { queryKeys } from "@/lib/api/queries";
import { suggestionsRun } from "@/features/manager/lib/managerStatus";

const POLL_MS = 3_000;
/** How often to look whether the run asked for has begun: for about a minute. */
const START_CHECKS = 20;

/** Whether the Mac answers and how its scheduled runs went (#632); only asked for when `enabled`. */
export const useManagerStatus = (enabled = true) =>
  useQuery({
    queryKey: queryKeys.managerStatus,
    queryFn: getManagerStatus,
    enabled,
    networkMode: "always",
    retry: false,
    // While suggestions are being made, so the new lists show up by themselves.
    refetchInterval: ({ state }) => (suggestionsRun(state.data)?.ok === null ? POLL_MS : false),
  });

/**
 * "Suggest again" (#632): starts the daily run now. It works in the background on the Mac, so this
 * waits until the status shows it, and the status query then follows it to its end.
 */
export function useSuggestAgain() {
  const client = useQueryClient();
  const status = useManagerStatus().data;
  const run = suggestionsRun(status);

  // undefined: no status yet; null: no run has ended, or the newest is still working.
  const finishedAt = status && (run?.finishedAt ?? null);
  const seen = useRef(finishedAt);
  useEffect(() => {
    const before = seen.current;
    if (finishedAt === undefined || finishedAt === before) return;
    // Working again: the lists are new once the time changes.
    if (finishedAt === null && before !== undefined) return;
    seen.current = finishedAt;
    // Nothing to reload on the first status: the lists were loaded at the same time.
    if (before !== undefined) void client.invalidateQueries({ queryKey: queryKeys.dashboard });
  }, [client, finishedAt]);

  const start = useMutation({
    mutationFn: async () => {
      const newest = async () => {
        const options = { queryKey: queryKeys.managerStatus, queryFn: getManagerStatus };
        return suggestionsRun(await client.fetchQuery({ ...options, staleTime: 0, retry: false }));
      };
      const before = await newest();
      try {
        await startSuggestions();
      } catch (error) {
        // Somebody was faster, e.g. the daily schedule: then this one is as good.
        if (!(error instanceof ApiRequestError && error.status === 409)) throw error;
        if (before?.ok === null) return;
      }
      for (let check = 0; check < START_CHECKS; check++) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        if ((await newest())?.startedAt !== before?.startedAt) return;
      }
      throw new Error("The run didn't start. Try again.");
    },
    networkMode: "always",
  });

  const isBusy = start.isPending || run?.ok === null;
  return {
    start: () => start.mutate(),
    isBusy,
    error: start.error?.message,
    /** The run asked for on this page has written new lists. */
    isDone: start.isSuccess && !isBusy && run?.ok === true,
  };
}
