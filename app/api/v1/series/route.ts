import { SeriesCreateBodySchema } from "@/lib/types/api";
import { feedOk, readFeedQuery } from "@/server/api/feed";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `GET /api/v1/series` (#459): all live series, oldest first. With `?updatedSince=` the
 * changes feed (#456), paged with `limit` / `after` (#315):
 * `{ data: { items, deleted }, meta: { cursor, hasMore, next? } }`.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  const { updatedSince, limit, after } = readFeedQuery(request);
  if (updatedSince === undefined) return ok(await api.listTaskSeries());
  return feedOk(await api.listTaskSeriesChanges(updatedSince, new Date(), { limit, after }));
});

/**
 * `POST /api/v1/series`: creates the series and its occurrences through the horizon (201).
 * 422 `timeZone` without a saved time zone, 403 for a label of another user.
 */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  readQuery(request, []);
  const body = SeriesCreateBodySchema.parse(await readJson(request));
  const series = await api.createTaskSeries(body);
  return created(series, `/api/v1/series/${series.id}`);
});
