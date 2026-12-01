import { LabelPatchBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, ok, readJson } from "@/server/api/json";
import { NotFoundError } from "@/server/services/errors";

type Params = { id: string };

/** `GET /api/v1/labels/{id}` (#457): one label; 404 for an unknown or another user's id. */
export const GET = handle<Params>({ access: "read" }, async ({ api, params }) => {
  const label = await api.getLabel(params.id);
  if (!label) throw new NotFoundError("label", params.id);
  return ok(label);
});

/** `PATCH /api/v1/labels/{id}`: rename and/or recolor; returns the new label. */
export const PATCH = handle<Params>({ access: "write" }, async ({ api, request, params }) => {
  const patch = LabelPatchBodySchema.parse(await readJson(request));
  return ok(await api.updateLabel(params.id, patch));
});

/** `DELETE /api/v1/labels/{id}`: soft delete; tasks and series lose the label (204). */
export const DELETE = handle<Params>({ access: "delete" }, async ({ api, params }) => {
  await api.deleteLabel(params.id);
  return noContent();
});
