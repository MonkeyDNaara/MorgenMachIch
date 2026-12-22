import { z } from "zod";
import { QueryClient } from "@tanstack/react-query";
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
} as const;

export const listTasks = (fetchImpl?: typeof fetch): Promise<Task[]> =>
  apiRequest(z.array(TaskSchema), "/api/v1/tasks", { fetchImpl });

export const listLabels = (fetchImpl?: typeof fetch): Promise<Label[]> =>
  apiRequest(z.array(LabelSchema), "/api/v1/labels", { fetchImpl });

export const listSeries = (fetchImpl?: typeof fetch): Promise<TaskSeries[]> =>
  apiRequest(z.array(TaskSeriesSchema), "/api/v1/series", { fetchImpl });

export const getSettings = (fetchImpl?: typeof fetch): Promise<AppSettings> =>
  apiRequest(AppSettingsSchema, "/api/v1/settings", { fetchImpl });

/** How often a failed read is tried again: twice for no answer / 5xx, never for a 4xx. */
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
      queries: { staleTime: 30_000, retry: shouldRetry, refetchOnWindowFocus: true },
      mutations: { networkMode: "always", retry: false },
    },
  });
}
