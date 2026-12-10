import { WorkoutCreateBodySchema, WorkoutStatusQuerySchema } from "@/lib/types/api";
import { feedOk, readFeedQuery } from "@/server/api/feed";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/workouts` (#509, owner only): workouts newest day first, `?status=draft|completed`.
 * With `?updatedSince=` the changes feed `{ data: { items, deleted }, meta: { cursor, hasMore,
 * next? } }`, paged with `limit` / `after` (#315) — the
 * check-in reads `?status=completed&updatedSince=<last cursor>` (#513). The cursor overlaps the
 * previous read by a few seconds, so consumers upsert by id.
 */
export const GET = handle({ access: "health:read" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const query = readFeedQuery(request, ["status"]);
  const filter = WorkoutStatusQuerySchema.parse({ status: query.status });
  if (query.updatedSince === undefined) return ok(await api.getWorkouts(filter));
  return feedOk(
    await api.listWorkoutChanges(query.updatedSince, new Date(), filter, {
      limit: query.limit,
      after: query.after,
    }),
  );
});

/** `POST /api/v1/workouts`: a new draft with its sets; 422 for a foreign or deleted exercise. */
export const POST = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const body = WorkoutCreateBodySchema.parse(await readJson(request));
  const workout = await api.createWorkout(body);
  return created(workout, `/api/v1/workouts/${workout.id}`);
});
