import { newTaskFromBody, TaskCreateBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `GET /api/v1/tasks` (#458): all live tasks with subtasks and `labelIds`. With
 * `?updatedSince=` the changes feed (#456): `{ data: { items, deleted }, meta: { cursor } }`.
 * Both top up series occurrences first (once per local day) — a GET with a documented
 * side effect, so a new day's occurrences show up.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  const { updatedSince } = readQuery(request, ["updatedSince"]);
  if (updatedSince === undefined) return ok(await api.getTasks());
  const { items, deleted, cursor } = await api.listTaskChanges(updatedSince);
  return ok({ items, deleted }, { cursor });
});

/** `POST /api/v1/tasks`: only `title` is required; 403 for a label of another user. */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  readQuery(request, []);
  const body = TaskCreateBodySchema.parse(await readJson(request));
  const task = await api.createTask(newTaskFromBody(body));
  return created(task, `/api/v1/tasks/${task.id}`);
});
