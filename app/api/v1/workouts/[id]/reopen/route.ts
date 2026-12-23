import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `POST /api/v1/workouts/{id}/reopen` (#433, owner only): the Undo of "Mark as completed" —
 * the workout is a draft again, or 409 while its training has another open session (#573).
 * Idempotent; no body.
 */
export const POST = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  return ok(await api.reopenWorkout(params.id));
});
