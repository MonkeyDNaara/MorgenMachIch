import { WorkoutCreateBodySchema, WorkoutStatusQuerySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/workouts` (#509, owner only): workouts newest day first, `?status=draft|completed`.
 * With `?updatedSince=` the changes feed `{ data: { items, deleted }, meta: { cursor } }` — the
 * check-in reads `?status=completed&updatedSince=<last cursor>` (#513). The cursor overlaps the
 * previous read by a few seconds, so consumers upsert by id.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const query = readQuery(request, ["status", "updatedSince"]);
  const filter = WorkoutStatusQuerySchema.parse({ status: query.status });
  if (query.updatedSince === undefined) return ok(await api.getWorkouts(filter));
  const { items, deleted, cursor } = await api.listWorkoutChanges(
    query.updatedSince,
    new Date(),
    filter,
  );
  return ok({ items, deleted }, { cursor });
});

/** `POST /api/v1/workouts`: a new draft with its sets; 422 for a foreign or deleted exercise. */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const body = WorkoutCreateBodySchema.parse(await readJson(request));
  const workout = await api.createWorkout(body);
  return created(workout, `/api/v1/workouts/${workout.id}`);
});
