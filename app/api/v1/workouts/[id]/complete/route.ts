import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `POST /api/v1/workouts/{id}/complete` (#509, owner only): "Training finished". Idempotent —
 * completing a completed workout returns it unchanged. No body.
 */
export const POST = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  return ok(await api.completeWorkout(params.id));
});
