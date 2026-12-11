import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { NotFoundError } from "@/server/services/errors";

type Params = { id: string };

/**
 * `GET /api/v1/series/{id}/occurrences` (#459): the counts of the delete dialog (#148) —
 * `upcoming` (open, from today on) and `total`, deleted occurrences not counted. The service
 * alone answers 0 for a foreign id, so the series is looked up first (404).
 */
export const GET = handle<Params>({ access: "read" }, async ({ api, request, params }) => {
  readQuery(request, []);
  if (!(await api.getTaskSeries(params.id))) throw new NotFoundError("series", params.id);
  return ok(await api.countSeriesOccurrences(params.id));
});
