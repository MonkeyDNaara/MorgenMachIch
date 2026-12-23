import { TrainingStartBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/**
 * `POST /api/v1/trainings/{id}/start` (#571, owner only): `201` with a new session on the local
 * day `{ date }`, or `200` with the open one ("Continue") — never a second open session.
 */
export const POST = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const body = TrainingStartBodySchema.parse(await readJson(request));
  const started = await api.startTraining(params.id, body);
  return started.created
    ? created(started.workout, `/api/v1/workouts/${started.workout.id}`)
    : ok(started.workout);
});
