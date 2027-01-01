import "server-only";
import { isFlagOn } from "@/lib/utils/envFlag";
import { parseServerEnv, type ServerEnv } from "@/server/env/parseServerEnv";
import { parseAuthEnv, type AuthEnv } from "@/server/env/parseAuthEnv";
import { parseLearningEnv, type LearningEnv } from "@/server/env/parseLearningEnv";
import { parseManagerEnv, type ManagerEnv } from "@/server/env/parseManagerEnv";

let cached: ServerEnv | undefined;

/**
 * Validated server environment. Read lazily on first use, so `next build` and CI
 * (which have no database) never need the variables.
 */
export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}

let cachedAuth: AuthEnv | undefined;

/** Validated Neon Auth environment (#309), read lazily on the first auth request. */
export function getAuthEnv(): AuthEnv {
  cachedAuth ??= parseAuthEnv(process.env);
  return cachedAuth;
}

let cachedLearning: { env: LearningEnv | null } | undefined;

/** Daily Learning Agent settings (#462), or null while the feature is off. */
export function getLearningEnv(): LearningEnv | null {
  cachedLearning ??= { env: parseLearningEnv(process.env) };
  return cachedLearning.env;
}

let cachedManager: { env: ManagerEnv | null } | undefined;

/** Manager chat settings (#631), or null while the feature is off. */
export function getManagerEnv(): ManagerEnv | null {
  cachedManager ??= { env: parseManagerEnv(process.env) };
  return cachedManager.env;
}

/**
 * Shows the owner what the agents wrote on the dashboard (#427). Off unless `MANAGER_WIDGET` is
 * "1" or "true", so it reaches production only after its security review.
 */
export const isManagerWidgetOn = (): boolean => isFlagOn(process.env.MANAGER_WIDGET);
