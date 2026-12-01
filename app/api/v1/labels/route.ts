import { LabelCreateBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `GET /api/v1/labels` (#457): all live labels, oldest first. With `?updatedSince=` the
 * changes feed (#456): `{ data: { items, deleted }, meta: { cursor } }`; the cursor always
 * comes from the server clock.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  const { updatedSince } = readQuery(request, ["updatedSince"]);
  if (updatedSince === undefined) return ok(await api.getLabels());
  const { items, deleted, cursor } = await api.listLabelChanges(updatedSince);
  return ok({ items, deleted }, { cursor });
});

/** `POST /api/v1/labels`: a new label; 422 with the path `name` if the name is taken. */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  const body = LabelCreateBodySchema.parse(await readJson(request));
  const label = await api.createLabel(body);
  return created(label, `/api/v1/labels/${label.id}`);
});
