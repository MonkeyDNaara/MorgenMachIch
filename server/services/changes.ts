import "server-only";
import { and, asc, eq, gt, isNotNull } from "drizzle-orm";
import { changesCursor, parseUpdatedSince } from "@/lib/domain/updatedSince";
import { exercises, labels, taskSeries, tasks, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { ValidationError } from "@/server/services/errors";

/** A row that was soft-deleted since the cursor — only its id, so the domain types stay. */
export type DeletedRecord = { id: string; deletedAt: string };

/**
 * One answer of the changes feed (#456): live rows changed after `since` as `items`,
 * soft-deleted ones as `deleted`, and the `cursor` for the next call (`meta.cursor`).
 */
export type Changes<T> = { items: T[]; deleted: DeletedRecord[]; cursor: string };

/** `updatedSince` → `Date`, or a 422 with the path `updatedSince`. */
export function readUpdatedSince(value: string): Date {
  const since = parseUpdatedSince(value);
  if (since === null) {
    throw new ValidationError("changes", [
      {
        path: "updatedSince",
        message: "Expected an ISO 8601 datetime with an offset or Z, e.g. 2026-11-27T10:00:00Z",
      },
    ]);
  }
  return since;
}

/**
 * The cursor comes from the app clock at the **start** of the request, like every
 * `updated_at` the services write — never from Postgres' `now()`.
 */
export const cursorAt = changesCursor;

type FeedTable =
  typeof labels | typeof tasks | typeof taskSeries | typeof exercises | typeof workouts;

/** The user's rows of `table` soft-deleted after `since`, oldest change first. */
export async function deletedSince(
  db: Database,
  table: FeedTable,
  userId: string,
  since: Date,
): Promise<DeletedRecord[]> {
  const rows = await db
    .select({ id: table.id, deletedAt: table.deletedAt })
    .from(table)
    .where(and(eq(table.userId, userId), isNotNull(table.deletedAt), gt(table.updatedAt, since)))
    .orderBy(asc(table.updatedAt), asc(table.id));
  return rows.map((row) => ({ id: row.id, deletedAt: (row.deletedAt as Date).toISOString() }));
}
