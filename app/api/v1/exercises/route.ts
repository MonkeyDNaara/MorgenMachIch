import { ExerciseCreateBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/exercises` (#508, owner only): the owner's exercises, oldest first. With
 * `?updatedSince=` the changes feed: `{ data: { items, deleted }, meta: { cursor } }`.
 * Anyone but the owner gets the unknown-endpoint 404 — before the query is even read.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const { updatedSince } = readQuery(request, ["updatedSince"]);
  if (updatedSince === undefined) return ok(await api.getExercises());
  const { items, deleted, cursor } = await api.listExerciseChanges(updatedSince);
  return ok({ items, deleted }, { cursor });
});

/** `POST /api/v1/exercises`: a new exercise; 422 with the path `name` if the name is taken. */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const body = ExerciseCreateBodySchema.parse(await readJson(request));
  const exercise = await api.createExercise(body);
  return created(exercise, `/api/v1/exercises/${exercise.id}`);
});
