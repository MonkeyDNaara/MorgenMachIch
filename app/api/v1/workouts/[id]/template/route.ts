import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `GET /api/v1/workouts/{id}/template` (#509, owner only): "Repeat last training" — an unsaved
 * draft with the same exercises, weights and timer settings; reps empty, `lastReps` as a hint.
 * Nothing is stored; the client POSTs it when the training starts.
 */
export const GET = handle<Params>({ access: "health:read" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  return ok(await api.templateFrom(params.id));
});
