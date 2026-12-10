import "server-only";
import { ApiError } from "@/server/api/errors";

/**
 * Owner-only features (#508): Learn today (#462) and Training (#506) belong to one person.
 * Everyone else — and everyone while no owner is configured — gets exactly the 404 of an
 * unknown `/api/v1` path, so the routes look like they don't exist.
 *
 * The owner id is today's `LEARNING_OWNER_ID` (decision 12 of #506: no new env variable);
 * the caller passes it in, so these functions stay pure and testable.
 */

/** The body of the catch-all `/api/v1/[...path]` route — kept identical on purpose. */
export const UNKNOWN_ENDPOINT_MESSAGE = "There is no such endpoint. See docs/API.md.";

/** True when an owner is configured and `userId` is that owner. */
export function isOwnerId(ownerId: string | null, userId: string | null): boolean {
  return ownerId !== null && userId !== null && userId === ownerId;
}

/** The unknown-endpoint 404 every non-owner gets. */
export function notOwner(): never {
  throw new ApiError(404, "not_found", UNKNOWN_ENDPOINT_MESSAGE);
}

/** Throws the unknown-endpoint 404 unless `userId` is the owner. */
export function requireOwner(ownerId: string | null, userId: string): void {
  if (!isOwnerId(ownerId, userId)) notOwner();
}

/**
 * Owner check for Server Components (#467): the caller passes how to read the session.
 * Never throws; a failing session check counts as "no". No owner configured → no lookup.
 */
export async function isOwnerFrom(
  ownerId: string | null,
  readUserId: () => Promise<string | null>,
): Promise<boolean> {
  if (ownerId === null) return false;
  try {
    return isOwnerId(ownerId, await readUserId());
  } catch {
    return false;
  }
}
