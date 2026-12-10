import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `GET /api/v1/exercises/{id}/progression?limit=` (#509, owner only): the top set (heaviest,
 * then most reps) of each of the last `limit` completed workouts, oldest first. `limit` 1–50,
 * default 10; anything else is a 422 with the path `limit`.
 */
export const GET = handle<Params>({ access: "health:read" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const { limit } = readQuery(request, ["limit"]);
  return ok(await api.getProgression(params.id, limit === undefined ? undefined : Number(limit)));
});
