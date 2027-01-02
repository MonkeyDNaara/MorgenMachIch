import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { withoutControlCharacters, withoutControlOnlyTitles } from "@/lib/domain/controlCharacters";
import { TaskSeriesSchema, type TaskSeries } from "@/lib/types";
import type {
  SeriesCreateBodySchema,
  SeriesDeleteQuerySchema,
  SeriesPatchBodySchema,
} from "@/lib/types/api";

/**
 * The series writes of `/api/v1` (#550: create from the task drawer; #551: the quick-add Undo;
 * #552: edit, pause / resume, the delete counts). Control characters are removed from every text,
 * because the server refuses them (#665); a template subtask whose title that would empty is not
 * sent.
 */

/** The text of a series body the way it is sent. */
const sendable = <T extends { subtaskTemplate?: { title: string }[] }>(body: T): T =>
  withoutControlCharacters(
    body.subtaskTemplate
      ? { ...body, subtaskTemplate: withoutControlOnlyTitles(body.subtaskTemplate) }
      : body,
  );

const seriesPath = (id: string) => `/api/v1/series/${encodeURIComponent(id)}`;

export type SeriesCreateInput = z.input<typeof SeriesCreateBodySchema>;

/** Creates the series; the server generates its occurrences (refetch the tasks afterwards). */
export const createSeries = (body: SeriesCreateInput): Promise<TaskSeries> =>
  apiRequest(TaskSeriesSchema, "/api/v1/series", {
    method: "POST",
    body: sendable(body),
  });

export type SeriesPatchInput = z.input<typeof SeriesPatchBodySchema>;

/**
 * Changes the series. Only `active` pauses or resumes; anything else edits the template and the
 * server regenerates the upcoming open occurrences (refetch the tasks afterwards).
 */
export const patchSeries = (id: string, body: SeriesPatchInput): Promise<TaskSeries> =>
  apiRequest(TaskSeriesSchema, seriesPath(id), {
    method: "PATCH",
    body: sendable(body),
  });

const OccurrenceCountsSchema = z.object({ upcoming: z.number(), total: z.number() });
export type OccurrenceCounts = z.infer<typeof OccurrenceCountsSchema>;

/** How many tasks each delete choice touches: the open upcoming ones and all of them. */
export const getSeriesOccurrences = (id: string): Promise<OccurrenceCounts> =>
  apiRequest(OccurrenceCountsSchema, `${seriesPath(id)}/occurrences`);

export type SeriesOccurrences = z.input<typeof SeriesDeleteQuerySchema>["occurrences"];

/**
 * Deletes the series; `occurrences` says what happens to its tasks — `keep` turns them into
 * standalone tasks, `upcoming` deletes the open future ones, `all` deletes every one.
 */
export const deleteSeries = (id: string, occurrences: SeriesOccurrences): Promise<void> =>
  apiRequest(z.undefined(), `${seriesPath(id)}?occurrences=${encodeURIComponent(occurrences)}`, {
    method: "DELETE",
  });
