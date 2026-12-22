import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `POST /api/v1/tasks/{id}/restore` (#550): undoes `DELETE` — the Undo of the app's delete
 * toast. The same task comes back (id, status, labels, subtasks, order); 404 for a task that
 * isn't deleted, isn't the user's, or is a series occurrence.
 */
export const POST = handle<{ id: string }>(
  { access: "write" },
  async ({ api, request, params }) => {
    readQuery(request, []);
    return ok(await api.restoreTask(params.id));
  },
);
