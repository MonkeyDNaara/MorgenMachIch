import { TrainingPatchBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

type Params = { id: string };

/** `PATCH /api/v1/trainings/{id}` (#571, owner only): any subset; only `isWarmup` changes sessions. */
export const PATCH = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const patch = TrainingPatchBodySchema.parse(await readJson(request));
  return ok(await api.updateTraining(params.id, patch));
});

/** `DELETE /api/v1/trainings/{id}`: soft delete; completed sessions stay, an open one goes (204). */
export const DELETE = handle<Params>({ access: "delete" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  await api.deleteTraining(params.id);
  return noContent();
});
