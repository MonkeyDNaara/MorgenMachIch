import { TrainingCreateBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/trainings` (#571, owner only): the owner's trainings with their exercises,
 * oldest first; `openWorkoutId` is the session that was started and not finished. Session only,
 * also for reading: a `health:read` key reads workouts, open ones too, never the trainings.
 */
export const GET = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  return ok(await api.getTrainings());
});

/** `POST /api/v1/trainings`: a new training; 422 with the path `name` if the name is taken. */
export const POST = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const body = TrainingCreateBodySchema.parse(await readJson(request));
  const training = await api.createTraining(body);
  return created(training, `/api/v1/trainings/${training.id}`);
});
