import "server-only";
import { isOwnerFrom, isOwnerId, notOwner } from "@/server/auth/owner";
import type { LearningEnv } from "@/server/env/parseLearningEnv";

/**
 * The learning widget belongs to one person (#462): the n8n table holds Niko's topics and
 * every call costs Anthropic credits. Thin wrappers over the shared owner gate (#508) that
 * also hand back the learning settings.
 */
const ownerOf = (env: LearningEnv | null) => env?.LEARNING_OWNER_ID ?? null;

/** True when the feature is on and `userId` is the one person it belongs to. */
export function isLearningOwnerId(
  env: LearningEnv | null,
  userId: string | null,
): env is LearningEnv {
  return isOwnerId(ownerOf(env), userId);
}

/** The learning settings for the owner; anyone else gets the unknown-endpoint 404. */
export function requireLearningOwner(env: LearningEnv | null, userId: string): LearningEnv {
  if (!isLearningOwnerId(env, userId)) notOwner();
  return env;
}

/** Server-side owner check for pages (#467). */
export function isLearningOwnerFrom(
  env: LearningEnv | null,
  readUserId: () => Promise<string | null>,
): Promise<boolean> {
  return isOwnerFrom(ownerOf(env), readUserId);
}
