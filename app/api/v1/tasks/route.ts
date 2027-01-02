import { newTaskFromBody, TaskCreateBodySchema } from "@/lib/types/api";
import { schedulePurge } from "@/server/api/dailyPurge";
import { feedOk, readFeedQuery } from "@/server/api/feed";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { runFullRead } from "@/server/api/readSlot";

/**
 * `GET /api/v1/tasks` (#458): all live tasks with subtasks and `labelIds`. With
 * `?updatedSince=` the changes feed (#456), paged with `limit` / `after` (#315):
 * `{ data: { items, deleted }, meta: { cursor, hasMore, next? } }`.
 * Both top up series occurrences first (once per local day) — a GET with a documented
 * side effect, so a new day's occurrences show up. The day's first call also purges rows that
 * were deleted more than 30 days ago, after the answer was sent (#412); very many deleted rows go
 * earlier (#664). The full list takes its turn with the other complete reads (#658), the feed doesn't.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  const { updatedSince, limit, after } = readFeedQuery(request);
  schedulePurge(api.ctx.db);
  if (updatedSince === undefined) return runFullRead(async () => ok(await api.getTasks()));
  return feedOk(await api.listTaskChanges(updatedSince, new Date(), { limit, after }));
});

/** `POST /api/v1/tasks`: only `title` is required; 403 for a label of another user. */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  readQuery(request, []);
  const body = TaskCreateBodySchema.parse(await readJson(request));
  const task = await api.createTask(newTaskFromBody(body));
  return created(task, `/api/v1/tasks/${task.id}`);
});
