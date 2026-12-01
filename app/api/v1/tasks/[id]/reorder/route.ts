import { TaskReorderBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { NotFoundError } from "@/server/services/errors";

/**
 * `POST /api/v1/tasks/{id}/reorder` (#458): the Backlog move (#75) between `prevId` and
 * `nextId` (`null` = the start / end). With filters on they are the visible neighbours, so
 * they don't have to be adjacent. 404 for an unknown task; 422 when the task or a neighbour
 * isn't in the Backlog (any more) — a stale drag.
 */
export const POST = handle<{ id: string }>(
  { access: "write" },
  async ({ api, request, params }) => {
    readQuery(request, []);
    const { prevId, nextId } = TaskReorderBodySchema.parse(await readJson(request));
    if (!(await api.getTask(params.id))) throw new NotFoundError("task", params.id);
    await api.reorderBacklogTask(params.id, prevId, nextId);
    return noContent();
  },
);
