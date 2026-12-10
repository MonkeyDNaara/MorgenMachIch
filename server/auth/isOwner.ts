import "server-only";
import { isOwnerFrom } from "@/server/auth/owner";
import { requireUser } from "@/server/auth/session";
import { getLearningEnv } from "@/server/env";

/** The configured owner's user id (today `LEARNING_OWNER_ID`, decision 12 of #506), or null. */
export function getOwnerId(): string | null {
  return getLearningEnv()?.LEARNING_OWNER_ID ?? null;
}

/**
 * Is the signed-in user the owner? For Server Components: owner-only pages call `notFound()`
 * on false, menu items render nothing.
 */
export function isOwner(): Promise<boolean> {
  return isOwnerFrom(getOwnerId(), async () => {
    const auth = await requireUser();
    return auth.ok ? auth.userId : null;
  });
}
