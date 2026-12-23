import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `GET /api/v1/trainings/{id}/workouts?limit=` (#571, owner only): the last completed sessions
 * of a training, newest first. `limit` 1–50, default 10; else a 422 with the path `limit`.
 */
export const GET = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const { limit } = readQuery(request, ["limit"]);
  return ok(
    await api.getTrainingWorkouts(params.id, limit === undefined ? undefined : Number(limit)),
  );
});
