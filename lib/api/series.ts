import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { TaskSeriesSchema, type TaskSeries } from "@/lib/types";
import type { SeriesCreateBodySchema, SeriesDeleteQuerySchema } from "@/lib/types/api";

/**
 * The series writes of `/api/v1` (#550: create from the task drawer; #551: the quick-add Undo;
 * the rest in #552).
 */

export type SeriesCreateInput = z.input<typeof SeriesCreateBodySchema>;

/** Creates the series; the server generates its occurrences (refetch the tasks afterwards). */
export const createSeries = (body: SeriesCreateInput): Promise<TaskSeries> =>
  apiRequest(TaskSeriesSchema, "/api/v1/series", { method: "POST", body });

export type SeriesOccurrences = z.input<typeof SeriesDeleteQuerySchema>["occurrences"];

/**
 * Deletes the series; `occurrences` says what happens to its tasks — `keep` turns them into
 * standalone tasks, `upcoming` deletes the open future ones, `all` deletes every one.
 */
export const deleteSeries = (id: string, occurrences: SeriesOccurrences): Promise<void> =>
  apiRequest(
    z.undefined(),
    `/api/v1/series/${encodeURIComponent(id)}?occurrences=${encodeURIComponent(occurrences)}`,
    { method: "DELETE" },
  );
