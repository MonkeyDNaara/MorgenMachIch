import { WorkoutCompleteBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { ok, readOptionalJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `POST /api/v1/workouts/{id}/complete` (#509, owner only): "Training finished". Idempotent —
 * completing a completed workout returns it unchanged. Optional body
 * `{ date }` (#559): the local day the training counts for; without it the day stays.
 */
export const POST = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const body = WorkoutCompleteBodySchema.optional().parse(await readOptionalJson(request));
  return ok(await api.completeWorkout(params.id, body));
});
