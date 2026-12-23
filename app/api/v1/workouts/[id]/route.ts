import { WorkoutPatchBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";
import { NotFoundError, ValidationError } from "@/server/services/errors";

type Params = { id: string };

/** `GET /api/v1/workouts/{id}` (#509, owner only): one workout with its sets. */
export const GET = handle<Params>({ access: "health:read" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const workout = await api.getWorkout(params.id);
  if (!workout) throw new NotFoundError("workout", params.id);
  return ok(workout);
});

/** `PATCH /api/v1/workouts/{id}`: any subset; given `sets` replace all sets (autosave). */
export const PATCH = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const patch = WorkoutPatchBodySchema.parse(await readJson(request));
  return ok(await api.updateWorkout(params.id, patch));
});

/**
 * `DELETE /api/v1/workouts/{id}`: soft delete; shows up in the feed's `deleted` (204).
 * `?status=draft` ("Discard", #573) deletes only an open session; a completed one is a 409.
 */
export const DELETE = handle<Params>({ access: "delete" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const { status } = readQuery(request, ["status"]);
  if (status !== undefined && status !== "draft") {
    throw new ValidationError("query", [{ path: "status", message: "Must be draft" }]);
  }
  await api.deleteWorkout(params.id, { draftOnly: status === "draft" });
  return noContent();
});
