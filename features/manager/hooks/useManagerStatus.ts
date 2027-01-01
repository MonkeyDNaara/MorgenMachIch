"use client";

import { useEffect, useRef } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/api/client";
import { getManagerStatus, startSuggestions } from "@/lib/api/manager";
import { invalidateWhenSettled, queryKeys } from "@/lib/api/queries";
import { suggestionsRun } from "@/features/manager/lib/managerStatus";

const POLL_MS = 3_000;
/** How long to look whether the run asked for has begun. */
const START_MS = 60_000;
const SUGGEST_KEY = ["manager", "suggest"];

const STATUS = {
  queryKey: queryKeys.managerStatus,
  queryFn: getManagerStatus,
  networkMode: "always",
  retry: false,
} as const;

/** Whether the Mac answers and how its scheduled runs went (#632); only asked for when `enabled`. */
export const useManagerStatus = (enabled = true) =>
  useQuery({
    ...STATUS,
    enabled,
    // While suggestions are being made, so the new lists show up by themselves.
    refetchInterval: ({ state }) => (suggestionsRun(state.data)?.ok === null ? POLL_MS : false),
  });

/** Whether new suggestions are being made, from the click until the run has ended (#646). */
export function useIsSuggesting(enabled = true): boolean {
  const asking = useIsMutating({ mutationKey: SUGGEST_KEY }) > 0;
  const run = suggestionsRun(useManagerStatus(enabled).data);
  return asking || run?.ok === null;
}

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
    if (before !== undefined) invalidateWhenSettled(client, queryKeys.dashboard);
  }, [client, finishedAt]);

  const start = useMutation({
    mutationKey: SUGGEST_KEY,
    mutationFn: async () => {
      const newest = async () =>
        suggestionsRun(await client.fetchQuery({ ...STATUS, staleTime: 0 }));
      const before = await newest();
      try {
        await startSuggestions();
      } catch (error) {
        // Somebody was faster, e.g. the daily schedule: then this one is as good.
        if (!(error instanceof ApiRequestError && error.status === 409)) throw error;
        if (before?.ok === null) return;
      }
      let problem: unknown;
      // By the clock: a Mac that hangs needs up to 20 s for every answer.
      const giveUpAt = Date.now() + START_MS;
      while (Date.now() < giveUpAt) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        try {
          if ((await newest())?.startedAt !== before?.startedAt) return;
          problem = undefined;
        } catch (error) {
          // The run was accepted, so one lost answer is no reason to stop looking.
          problem = error;
        }
      }
      throw problem ?? new Error("The run didn't start. Try again.");
    },
    networkMode: "always",
  });

  const isBusy = useIsSuggesting();
  return {
    start: () => start.mutate(),
    isBusy,
    error: start.error?.message,
    /** How the run asked for on this page went. */
    result:
      start.isSuccess && !isBusy && run
        ? run.ok
          ? "The lists are up to date."
          : "That didn't work, the lists are still the old ones."
        : undefined,
  };
}
