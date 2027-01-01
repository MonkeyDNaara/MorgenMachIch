import { z } from "zod";
import { QueryClient, onlineManager } from "@tanstack/react-query";
import { ApiRequestError, apiRequest } from "@/lib/api/client";
import {
  AppSettingsSchema,
  LabelSchema,
  TaskSchema,
  TaskSeriesSchema,
  type AppSettings,
  type Label,
  type Task,
  type TaskSeries,
} from "@/lib/types";

/**
 * What the app reads from the server (#549): one full list per resource (decision 2 of #314 —
 * no changes feed in the client), refetched on window focus and after every change.
 */
export const queryKeys = {
  tasks: ["tasks"],
  labels: ["labels"],
  series: ["series"],
  settings: ["settings"],
  dataCounts: ["dataCounts"],
  /** One list per range of days: `[...queryKeys.dashboard, from, to]`. */
  dashboard: ["dashboard"],
  /** The chat with the Manager Agent and its scheduled runs (#632). */
  managerChat: ["manager", "chat"],
  managerRun: ["manager", "run"],
  managerStatus: ["manager", "status"],
} as const;

export const listTasks = (fetchImpl?: typeof fetch): Promise<Task[]> =>
  apiRequest(z.array(TaskSchema), "/api/v1/tasks", { fetchImpl });

export const listLabels = (fetchImpl?: typeof fetch): Promise<Label[]> =>
  apiRequest(z.array(LabelSchema), "/api/v1/labels", { fetchImpl });

export const listSeries = (fetchImpl?: typeof fetch): Promise<TaskSeries[]> =>
  apiRequest(z.array(TaskSeriesSchema), "/api/v1/series", { fetchImpl });

export const getSettings = (fetchImpl?: typeof fetch): Promise<AppSettings> =>
  apiRequest(AppSettingsSchema, "/api/v1/settings", { fetchImpl });

/** Age from which a cached list is loaded again when a screen or drawer opens. */
const STALE_MS = 30_000;
/** How long a drawer waits for the newer list before it opens with the cached one. */
const FRESH_WAIT_MS = 2_000;

/**
 * The list an edit form starts from (#564): loaded again when the cached one is older than
 * 30 s, so saving doesn't undo a change made on another device. The cached list stays the
 * fallback — offline, when the request fails or takes too long (a sleeping server), and while
 * a change of this list is still being sent, which the refetch would hide.
 */
export async function loadFreshList<T>(
  client: QueryClient,
  queryKey: readonly string[],
  queryFn: () => Promise<T[]>,
  waitMs = FRESH_WAIT_MS,
): Promise<T[]> {
  const cached = client.getQueryData<T[]>(queryKey);
  if (cached === undefined) return client.fetchQuery({ queryKey, queryFn });
  if (!onlineManager.isOnline() || client.isMutating({ mutationKey: queryKey }) > 0) return cached;
  // A change made while waiting may have updated the cache.
  const latest = () => client.getQueryData<T[]>(queryKey) ?? cached;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<T[]>((resolve) => {
    timer = setTimeout(() => resolve(latest()), waitMs);
  });
  const fresh = client
    .fetchQuery({ queryKey, queryFn, staleTime: STALE_MS, retry: false })
    .catch(latest);
  return Promise.race([fresh, giveUp]).finally(() => clearTimeout(timer));
}

/**
 * Loads a list again, but never while a change of it is still being sent: that would hide the
 * change for a moment (#564). Then it waits for the last one instead of leaving the refetch to
 * it — the refetch of that change may already be running and miss what the caller just saved.
 */
export function invalidateWhenSettled(client: QueryClient, queryKey: readonly string[]): void {
  const settled = () => client.isMutating({ mutationKey: queryKey }) === 0;
  if (settled()) {
    void client.invalidateQueries({ queryKey });
    return;
  }
  const unsubscribe = client.getMutationCache().subscribe(() => {
    if (!settled()) return;
    unsubscribe();
    void client.invalidateQueries({ queryKey });
  });
}

/**
 * After a timeout the server may have saved the change anyway (#564). Loads the lists it touches
 * again, so the person can check that before trying again. Other errors changed nothing.
 */
export function refetchAfterTimeout(
  client: QueryClient,
  error: unknown,
  ...queryKeys: (readonly string[])[]
): void {
  if (!(error instanceof ApiRequestError) || error.code !== "timeout") return;
  for (const queryKey of queryKeys) invalidateWhenSettled(client, queryKey);
}

type FirstLoad = {
  isLoadingError: boolean;
  error: Error | null;
  refetch: () => unknown;
};

/**
 * The error of a screen that needs several lists (#564): one failed first load is enough, also
 * while another list still loads. `retry` loads every failed list again, not just the first.
 */
export function firstLoadError(
  ...queries: FirstLoad[]
): { message: string; retry: () => void } | null {
  const failed = queries.filter((query) => query.isLoadingError);
  const error = failed[0]?.error;
  if (!error) return null;
  return { message: error.message, retry: () => failed.forEach((query) => void query.refetch()) };
}

/** How often a failed read is tried again: twice for no answer / 5xx, never for a 4xx or a timeout. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiRequestError && !error.retryable) return false;
  return failureCount < 2;
}

/**
 * The app's query client. Reads pause while offline and keep the last data on screen;
 * changes run in network mode `always`, so an offline change fails at once (and is undone)
 * instead of waiting in a hidden queue — online-first, decision 4 of #314.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: STALE_MS, retry: shouldRetry, refetchOnWindowFocus: true },
      mutations: { networkMode: "always", retry: false },
    },
  });
}
