import "server-only";
import { and, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { dashboardEntries, labels, taskSeries, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";

/** How long a deleted task, series or label stays in the database (#412). */
export const RETENTION_MS = 30 * 86_400_000;

/** Rows deleted before this moment are purged; a feed cursor must not be older (#412). */
export const retentionCutoff = (now: Date): Date => new Date(now.getTime() - RETENTION_MS);

/** The earliest day that is still "today" somewhere: UTC-12 is the last zone to finish a day. */
export const earliestLocalDay = (now: Date): string =>
  new Date(now.getTime() - 12 * 3_600_000).toISOString().slice(0, 10);

export type PurgeCounts = {
  tasks: number;
  taskSeries: number;
  labels: number;
  dashboardEntries: number;
};

/**
 * Removes tasks, series and labels for good that were deleted more than 30 days ago (#412);
 * subtasks and links cascade. The one service that isn't scoped to a user: it runs for **all
 * accounts**, so it only ever selects by `deleted_at` and returns counts, never content.
 *
 * - A deleted occurrence of an existing series (active or paused) is a tombstone that keeps the
 *   generator from creating it again, so it stays until its day is over in every time zone.
 * - Tasks kept from a deleted series stay: their `series_id` is already null, and the foreign
 *   key sets it to null for any other.
 * - An account with very many deleted rows loses the oldest ones earlier (`trimDeleted`, #664).
 * - Dashboard entries are removed at once since #674; this cleans up the ones marked as deleted before.
 * - Training data isn't purged yet (#429).
 * - It gives up when a row stays locked for 500 ms: deleting a label at the same moment locks the
 *   same rows in another order, and Postgres resolves such a deadlock only after 1 s, by failing
 *   either side. This way the user's request always wins; the caller tries again later.
 */
export async function purgeDeleted(db: Database, now: Date = new Date()): Promise<PurgeCounts> {
  const cutoff = retentionCutoff(now);
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '500ms'`);
    const deletedSeries = tx
      .select({ id: taskSeries.id })
      .from(taskSeries)
      .where(isNotNull(taskSeries.deletedAt));
    const purgedTasks = await tx
      .delete(tasks)
      .where(
        and(
          lt(tasks.deletedAt, cutoff),
          or(
            isNull(tasks.seriesId),
            lt(tasks.occurrenceDate, earliestLocalDay(now)),
            inArray(tasks.seriesId, deletedSeries),
          ),
        ),
      )
      .returning({ id: tasks.id });
    const purgedSeries = await tx
      .delete(taskSeries)
      .where(lt(taskSeries.deletedAt, cutoff))
      .returning({ id: taskSeries.id });
    const purgedLabels = await tx
      .delete(labels)
      .where(lt(labels.deletedAt, cutoff))
      .returning({ id: labels.id });
    const purgedEntries = await tx
      .delete(dashboardEntries)
      .where(lt(dashboardEntries.deletedAt, cutoff))
      .returning({ id: dashboardEntries.id });
    return {
      tasks: purgedTasks.length,
      taskSeries: purgedSeries.length,
      labels: purgedLabels.length,
      dashboardEntries: purgedEntries.length,
    };
  });
}
