import { LabelCreateBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { feedOk, readFeedQuery } from "@/server/api/feed";

/**
 * `GET /api/v1/labels` (#457): all live labels, oldest first. With `?updatedSince=` the
 * changes feed (#456): `{ data: { items, deleted }, meta: { cursor, hasMore, next? } }`, paged
 * with `limit` / `after` (#315); the cursor always comes from the server clock.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  const { updatedSince, limit, after } = readFeedQuery(request);
  if (updatedSince === undefined) return ok(await api.getLabels());
  return feedOk(await api.listLabelChanges(updatedSince, new Date(), { limit, after }));
});

/** `POST /api/v1/labels`: a new label; 422 with the path `name` if the name is taken. */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  const body = LabelCreateBodySchema.parse(await readJson(request));
  const label = await api.createLabel(body);
  return created(label, `/api/v1/labels/${label.id}`);
});
