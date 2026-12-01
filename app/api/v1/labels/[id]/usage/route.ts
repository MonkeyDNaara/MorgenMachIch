import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { NotFoundError } from "@/server/services/errors";

/**
 * `GET /api/v1/labels/{id}/usage` (#457): how many not-deleted tasks carry
 * the label — the number the delete dialog shows. 404 for an unknown or another user's id.
 */
export const GET = handle<{ id: string }>({ access: "read" }, async ({ api, params }) => {
  if (!(await api.getLabel(params.id))) throw new NotFoundError("label", params.id);
  return ok({ taskCount: await api.countTasksWithLabel(params.id) });
});
