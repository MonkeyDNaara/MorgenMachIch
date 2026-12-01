import { TaskPatchBodySchema, taskPatchFromBody } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { NotFoundError } from "@/server/services/errors";

type Params = { id: string };

/** `GET /api/v1/tasks/{id}` (#458): one task; 404 for an unknown or another user's id. */
export const GET = handle<Params>({ access: "read" }, async ({ api, request, params }) => {
  readQuery(request, []);
  const task = await api.getTask(params.id);
  if (!task) throw new NotFoundError("task", params.id);
  return ok(task);
});

/**
 * `PATCH /api/v1/tasks/{id}`: any subset of the editable fields; `subtasks` and `labelIds`
 * replace the old lists. `completedAt` is the server's: set when the task becomes done.
 */
export const PATCH = handle<Params>({ access: "write" }, async ({ api, request, params }) => {
  readQuery(request, []);
  const patch = taskPatchFromBody(TaskPatchBodySchema.parse(await readJson(request)));
  return ok(await api.updateTask(params.id, patch));
});

/** `DELETE /api/v1/tasks/{id}`: soft delete (204); the feed lists it under `deleted`. */
export const DELETE = handle<Params>({ access: "delete" }, async ({ api, request, params }) => {
  readQuery(request, []);
  await api.deleteTask(params.id);
  return noContent();
});
