import "server-only";
import type { z } from "zod";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { getLearningEnv } from "@/server/env";
import { callLearning, type LearningAction } from "@/server/learning/client";
import { requireLearningOwner } from "@/server/learning/owner";

type LearningRouteOptions<R> = {
  /** Request body schema; without one the route reads no body. */
  body?: z.ZodType<unknown>;
  /** Schema of n8n's answer. */
  response: z.ZodType<R>;
};

/**
 * One `/api/learning/*` Route Handler (#462): `handle()` (CSRF checks, session, error
 * contract) → owner check (404 for everyone else) → body schema → n8n → `200 { data }`.
 * Session only (#315): no API key may read or drive the learning flow — every call reaches
 * n8n, and keys were never planned for it.
 * It uses none of the user's parallel slots (#609): n8n may take up to 60 s.
 * The owner check runs before the body is read, so other users learn nothing from a 422.
 */
export function learningRoute<R>(action: LearningAction, options: LearningRouteOptions<R>) {
  return handle({ access: "session", parallelLimit: false }, async ({ api, request }) => {
    const env = requireLearningOwner(getLearningEnv(), api.ctx.userId);
    const body = options.body ? options.body.parse(await readJson(request)) : undefined;
    return ok(await callLearning(env, action, options.response, { body }));
  });
}
