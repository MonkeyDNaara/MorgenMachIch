import { ExercisePatchBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { noContent, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";
import { NotFoundError } from "@/server/services/errors";

type Params = { id: string };

/** `GET /api/v1/exercises/{id}` (#508, owner only): one exercise; 404 for an unknown id. */
export const GET = handle<Params>({ access: "health:read" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const exercise = await api.getExercise(params.id);
  if (!exercise) throw new NotFoundError("exercise", params.id);
  return ok(exercise);
});

/** `PATCH /api/v1/exercises/{id}`: rename and/or change the kind; returns the exercise. */
export const PATCH = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const patch = ExercisePatchBodySchema.parse(await readJson(request));
  return ok(await api.updateExercise(params.id, patch));
});

/** `DELETE /api/v1/exercises/{id}`: soft delete; earlier workouts keep their sets (204). */
export const DELETE = handle<Params>({ access: "delete" }, async ({ api, request, params }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  await api.deleteExercise(params.id);
  return noContent();
});
