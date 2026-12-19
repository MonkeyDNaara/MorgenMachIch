import type { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { TaskSeriesSchema, type TaskSeries } from "@/lib/types";
import type { SeriesCreateBodySchema } from "@/lib/types/api";

/** The series writes of `/api/v1` (#550: create from the task drawer; the rest in #552). */

export type SeriesCreateInput = z.input<typeof SeriesCreateBodySchema>;

/** Creates the series; the server generates its occurrences (refetch the tasks afterwards). */
export const createSeries = (body: SeriesCreateInput): Promise<TaskSeries> =>
  apiRequest(TaskSeriesSchema, "/api/v1/series", { method: "POST", body });
