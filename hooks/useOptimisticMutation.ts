"use client";

import { onlineManager, useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { ApiRequestError, offlineError } from "@/lib/api/client";
import { useToast } from "@/components/ui/ToastProvider";

/** Error code of a change refused before it was sent (`refuse`). */
const REFUSED = "refused";

/** Errors whose own message says more than the caller's "Couldn't …", e.g. a full account (#657). */
const OWN_MESSAGE: ReadonlySet<string> = new Set(["network", "conflict", REFUSED]);

type Options<TVariables, TData, TCache> = {
  /** The server call. */
  mutationFn: (variables: TVariables) => Promise<TData>;
  /** The cached list this change shows up in at once. */
  queryKey: QueryKey;
  /** The instant result; leave out for a pessimistic change (it only refetches afterwards). */
  apply?: (current: TCache, variables: TVariables) => TCache;
  /**
   * Undoes `apply` for this change alone when the server refuses (e.g. removes one created
   * task); `previous` is the list as it was right before this change. Without it the whole
   * list is put back to `previous`, which also hides other changes still waiting.
   */
  rollback?: (current: TCache, variables: TVariables, previous: TCache) => TCache;
  /** A reason to refuse the change before anything happens (shown as the toast), or null. */
  refuse?: (variables: TVariables) => string | null;
  /** Further lists to refetch afterwards (e.g. tasks after a series change). */
  invalidate?: QueryKey[];
  /** Toast text when the server refuses the change; the API's message is used when absent. */
  errorMessage?: string | ((variables: TVariables) => string | undefined);
  onSuccess?: (data: TData, variables: TVariables) => void;
  /** Offers "Retry" in the error toast when trying again may help (#564). */
  retryAction?: boolean;
  /**
   * Sends the requests of this list one after another (#554, TanStack `scope`): the instant
   * result still shows at once, only the request waits, so the server stores quick clicks in
   * the order they were made. A request that hangs holds back the ones behind it until its
   * timeout (`lib/api/client.ts`).
   */
  serial?: boolean;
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
  rollback,
  refuse,
  invalidate = [],
  errorMessage,
  onSuccess,
  retryAction = false,
  serial = false,
}: Options<TVariables, TData, TCache>) {
  const client = useQueryClient();
  const { notify } = useToast();

  const mutation = useMutation({
    mutationKey: queryKey,
    // Same id for every change on this list, so they queue behind each other.
    scope: serial ? { id: JSON.stringify(queryKey) } : undefined,
    mutationFn,
    onMutate: async (variables: TVariables) => {
      if (!onlineManager.isOnline()) throw offlineError();
      const reason = refuse?.(variables);
      if (reason) throw new ApiRequestError(0, REFUSED, reason);
      if (!apply) return { previous: undefined, applied: false };
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<TCache>(queryKey);
      if (previous !== undefined) client.setQueryData<TCache>(queryKey, apply(previous, variables));
      return { previous, applied: previous !== undefined };
    },
    onError: (error, variables, context) => {
      if (context?.applied) {
        if (rollback) {
          client.setQueryData<TCache>(queryKey, (current) =>
            current === undefined || context.previous === undefined
              ? current
              : rollback(current, variables, context.previous),
          );
        } else {
          client.setQueryData(queryKey, context.previous);
        }
      }
      const own = error instanceof ApiRequestError && OWN_MESSAGE.has(error.code);
      const custom = typeof errorMessage === "function" ? errorMessage(variables) : errorMessage;
      if (error instanceof ApiRequestError && error.code === "timeout") {
        // Names what was changed and stays until it's read: it may or may not be saved (#564).
        notify(custom ? `${custom} ${error.message}` : error.message, {
          action: { label: "OK", onAction: () => {} },
          sticky: true,
        });
        return;
      }
      const canRetry = retryAction && error instanceof ApiRequestError && error.retryable;
      notify(own || !custom ? error.message : custom, {
        action: canRetry
          ? { label: "Retry", onAction: () => mutation.mutate(variables) }
          : undefined,
      });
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
  return mutation;
}
