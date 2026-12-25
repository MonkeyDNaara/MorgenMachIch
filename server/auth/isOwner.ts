import "server-only";
import { connection } from "next/server";
import { isOwnerFrom } from "@/server/auth/owner";
import { requireUser } from "@/server/auth/session";
import { getLearningEnv } from "@/server/env";

/** The configured owner's user id (today `LEARNING_OWNER_ID`, decision 12 of #506), or null. */
export function getOwnerId(): string | null {
  return getLearningEnv()?.LEARNING_OWNER_ID ?? null;
}

/**
 * Is the signed-in user the owner? For Server Components: owner-only pages call `notFound()`
 * on false, menu items render nothing. Decided per request: without `connection()` a build
 * without the owner id would prerender the pages as a static 404 (#597).
 */
export async function isOwner(): Promise<boolean> {
  await connection();
  return isOwnerFrom(getOwnerId(), async () => {
    const auth = await requireUser();
    return auth.ok ? auth.userId : null;
  });
}
