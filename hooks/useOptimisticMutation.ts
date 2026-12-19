"use client";

import { onlineManager, useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { ApiRequestError, offlineError } from "@/lib/api/client";
import { useToast } from "@/components/ui/ToastProvider";

type Options<TVariables, TData, TCache> = {
  /** The server call. */
  mutationFn: (variables: TVariables) => Promise<TData>;
  /** The cached list this change shows up in at once. */
  queryKey: QueryKey;
  /** The instant result; leave out for a pessimistic change (it only refetches afterwards). */
  apply?: (current: TCache, variables: TVariables) => TCache;
  /** Further lists to refetch afterwards (e.g. tasks after a series change). */
  invalidate?: QueryKey[];
  /** Toast text when the server refuses the change; the API's message is used when absent. */
  errorMessage?: string | ((variables: TVariables) => string | undefined);
  onSuccess?: (data: TData, variables: TVariables) => void;
};

/**
 * A change with the result shown at once (#549, decision 5 of #314): the cached list is
 * updated before the request, put back if the request fails, and a toast says why. Offline,
 * nothing is changed and the toast says so (no hidden queue). The lists are refetched once
 * the last change on them has settled (#550), so a quick second click is never overwritten by
 * the refetch of the first, and the screen ends with what the server stored.
 */
export function useOptimisticMutation<TVariables, TData = unknown, TCache = unknown>({
  mutationFn,
  queryKey,
  apply,
  invalidate = [],
  errorMessage,
  onSuccess,
}: Options<TVariables, TData, TCache>) {
  const client = useQueryClient();
  const { notify } = useToast();

  return useMutation({
    mutationKey: queryKey,
    mutationFn,
    onMutate: async (variables: TVariables) => {
      if (!onlineManager.isOnline()) throw offlineError();
      if (!apply) return { previous: undefined, applied: false };
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<TCache>(queryKey);
      if (previous !== undefined) client.setQueryData<TCache>(queryKey, apply(previous, variables));
      return { previous, applied: previous !== undefined };
    },
    onError: (error, variables, context) => {
      if (context?.applied) client.setQueryData(queryKey, context.previous);
      const offline = error instanceof ApiRequestError && error.code === "network";
      const custom = typeof errorMessage === "function" ? errorMessage(variables) : errorMessage;
      notify(offline || !custom ? error.message : custom);
    },
    onSuccess: (data, variables) => onSuccess?.(data, variables),
    onSettled: () => {
      // This change still counts as running here; refetch only after the last one.
      if (client.isMutating({ mutationKey: queryKey }) > 1) return;
      return Promise.all(
        [queryKey, ...invalidate].map((key) => client.invalidateQueries({ queryKey: key })),
      );
    },
  });
}
