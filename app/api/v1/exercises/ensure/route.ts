import { ExerciseEnsureBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `POST /api/v1/exercises/ensure` (#508, owner only): the exercises for `names` in their
 * order, creating the missing ones with `kind` (default `strength`) — the session view's
 * "Create “…”". Idempotent: a second call with the same names creates nothing.
 */
export const POST = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const { names, kind } = ExerciseEnsureBodySchema.parse(await readJson(request));
  return ok(await api.ensureExercises(names, kind));
});
