import { isPauseOnly, SeriesDeleteQuerySchema, SeriesPatchBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { NotFoundError } from "@/server/services/errors";

type Params = { id: string };

/** `GET /api/v1/series/{id}` (#459): one series; 404 for an unknown or another user's id. */
export const GET = handle<Params>({ access: "read" }, async ({ api, request, params }) => {
  readQuery(request, []);
  const series = await api.getTaskSeries(params.id);
  if (!series) throw new NotFoundError("series", params.id);
  return ok(series);
});

/**
 * `PATCH /api/v1/series/{id}`: a body with only `active` pauses or resumes (occurrences stay
 * as they are; resuming tops up). Any other field — also together with `active` — edits the
 * template and brings the open occurrences from today on in line, in place (#63).
 */
export const PATCH = handle<Params>({ access: "write" }, async ({ api, request, params }) => {
  readQuery(request, []);
  const body = SeriesPatchBodySchema.parse(await readJson(request));
  const series = isPauseOnly(body)
    ? await api.updateTaskSeries(params.id, body)
    : await api.updateTaskSeriesAndRegenerate(params.id, body);
  return ok(series);
});

/**
 * `DELETE /api/v1/series/{id}?occurrences=keep|upcoming|all` (#148), 204. No default:
 * `keep` turns every occurrence into a standalone task, `upcoming` also deletes the open
 * ones from today on, `all` deletes every occurrence, history included.
 */
export const DELETE = handle<Params>({ access: "delete" }, async ({ api, request, params }) => {
  const { occurrences } = SeriesDeleteQuerySchema.parse(readQuery(request, ["occurrences"]));
  if (occurrences === "keep") await api.deleteTaskSeriesKeepingTasks(params.id);
  else if (occurrences === "upcoming") await api.deleteTaskSeriesAndUpcoming(params.id);
  else await api.deleteTaskSeriesAndOccurrences(params.id);
  return noContent();
});
