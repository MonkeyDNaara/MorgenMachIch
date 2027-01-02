import "server-only";
import { z } from "zod";
import { and, asc, eq, gt, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { changesCursor, parseUpdatedSince } from "@/lib/domain/updatedSince";
import { appSettings, exercises, labels, taskSeries, tasks, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { CursorTooOldError, ValidationError } from "@/server/services/errors";
import { retentionCutoff } from "@/server/services/purge";
import { isUuid } from "@/server/services/shared";

/** A row that was soft-deleted since the cursor — only its id, so the domain types stay. */
export type DeletedRecord = { id: string; deletedAt: string };

/**
 * One answer of the changes feed (#456): live rows changed after `since` as `items`,
 * soft-deleted ones as `deleted`, and the `cursor` for the next call (`meta.cursor`).
 * Paged since #315: at most `limit` changes; with `hasMore` the client asks again with
 * `after=<next>` (same `updatedSince`) until `hasMore` is false, then keeps `cursor`.
 */
export type Changes<T> = {
  items: T[];
  deleted: DeletedRecord[];
  cursor: string;
  hasMore: boolean;
  next: string | null;
};

export const FEED_LIMIT_DEFAULT = 500;
export const FEED_LIMIT_MAX = 1000;

/** The paging query parameters as the route read them. */
export type FeedPageInput = { limit?: string; after?: string };

/** Where the last page ended: `updated_at` with microseconds (as text) and the id. */
type FeedPosition = { t: string; id: string };

const FeedPositionSchema = z.object({
  t: z.iso.datetime({ offset: true, precision: 6 }),
  // Any hex uuid, like `isUuid`: ids from a backup import need not be RFC variants, and a
  // stricter check would make such a row's page impossible to leave.
  id: z.string().refine(isUuid),
});

export function encodeFeedPosition(position: FeedPosition): string {
  return Buffer.from(JSON.stringify(position)).toString("base64url");
}

function decodeFeedPosition(value: string): FeedPosition | null {
  try {
    const parsed = FeedPositionSchema.safeParse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** `limit` (1–1000, default 500) and `after` (an earlier `meta.next`), or a 422 with the path. */
export function readFeedPage({ limit, after }: FeedPageInput): {
  limit: number;
  after: FeedPosition | null;
} {
  const issues: { path: string; message: string }[] = [];
  let size = FEED_LIMIT_DEFAULT;
  if (limit !== undefined) {
    size = /^\d{1,4}$/.test(limit) ? Number(limit) : NaN;
    if (!(size >= 1 && size <= FEED_LIMIT_MAX)) {
      issues.push({
        path: "limit",
        message: `Expected a whole number from 1 to ${FEED_LIMIT_MAX}`,
      });
    }
  }
  const position = after === undefined ? null : decodeFeedPosition(after);
  if (after !== undefined && position === null) {
    issues.push({ path: "after", message: "Send the meta.next of the previous page unchanged" });
  }
  if (issues.length > 0) throw new ValidationError("changes", issues);
  return { limit: size, after: position };
}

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

/** Training data: kept by a backup import and not purged (#429), unlike the other tables. */
const isTrainingTable = (table: FeedTable) => table === exercises || table === workouts;

/** Refuses a cursor from before the purge of deleted rows after 30 days (#412). */
function checkCursorAge(table: FeedTable, since: Date, now: Date): void {
  if (!isTrainingTable(table) && since < retentionCutoff(now)) throw new CursorTooOldError();
}

/**
 * Refuses a cursor from before a deletion the feed can't report: the hard deletes of a backup import
 * or "delete all data" (#412), and deleted rows removed early (#664). Without a settings row there
 * is no place for the reset marker, so every cursor is refused rather than a deletion lost.
 * **After the rows were read**: each of these writes sets the marker together with its deletes, so a
 * removal during the read is either in the rows or seen here.
 */
async function checkResetMarker(
  db: Database,
  table: FeedTable,
  userId: string,
  since: Date,
): Promise<void> {
  const training = isTrainingTable(table);
  const [row] = await db
    .select({ resetAt: training ? appSettings.trainingResetAt : appSettings.dataResetAt })
    .from(appSettings)
    .where(eq(appSettings.userId, userId));
  if (!row || (row.resetAt && since < row.resetAt)) throw new CursorTooOldError();
}

/**
 * One page of a changes feed (#456, paged since #315). Live and deleted rows share one
 * window ordered by `(updated_at, id)`, so a page never skips or repeats a row — even when an
 * import wrote thousands of rows with the same timestamp. The position keeps Postgres'
 * microseconds (a millisecond `Date` would land before the row and repeat it forever).
 * `liveWhere` narrows the live rows (e.g. `status`); deletions are always reported.
 * `load` returns the domain objects of the live rows (it applies "not deleted" itself).
 */
export async function pagedChanges<T extends { id: string }>({
  db,
  table,
  userId,
  updatedSince,
  now,
  page,
  liveWhere,
  load,
}: {
  db: Database;
  table: FeedTable;
  userId: string;
  updatedSince: string;
  now: Date;
  page: FeedPageInput;
  liveWhere?: SQL;
  load: (where: SQL) => Promise<T[]>;
}): Promise<Changes<T>> {
  const since = readUpdatedSince(updatedSince);
  const { limit, after } = readFeedPage(page);
  checkCursorAge(table, since, now);
  const cursor = cursorAt(now);
  const at = sql<string>`to_char(${table.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const rows = await db
    .select({ id: table.id, at, deletedAt: table.deletedAt })
    .from(table)
    .where(
      and(
        eq(table.userId, userId),
        gt(table.updatedAt, since),
        after
          ? sql`(${table.updatedAt}, ${table.id}) > (${after.t}::timestamptz, ${after.id}::uuid)`
          : undefined,
        liveWhere ? or(isNotNull(table.deletedAt), liveWhere) : undefined,
      ),
    )
    .orderBy(asc(table.updatedAt), asc(table.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const window = rows.slice(0, limit);
  const last = window.at(-1);
  const liveIds = window.filter((row) => row.deletedAt === null).map((row) => row.id);
  const loaded = liveIds.length > 0 ? await load(inArray(table.id, liveIds)) : [];
  await checkResetMarker(db, table, userId, since);
  const byId = new Map(loaded.map((item) => [item.id, item]));
  return {
    // In feed order; a row deleted between the two reads is simply left out.
    items: liveIds.flatMap((id) => byId.get(id) ?? []),
    deleted: window
      .filter((row) => row.deletedAt !== null)
      .map((row) => ({ id: row.id, deletedAt: (row.deletedAt as Date).toISOString() })),
    cursor,
    hasMore,
    next: hasMore && last ? encodeFeedPosition({ t: last.at, id: last.id }) : null,
  };
}
