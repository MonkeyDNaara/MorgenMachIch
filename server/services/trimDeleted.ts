import "server-only";
import { and, eq, isNotNull, notExists, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { DELETED_MAX } from "@/lib/constants/limits";
import {
  appSettings,
  labels,
  seriesLabels,
  subtasks,
  taskLabels,
  taskSeries,
  tasks,
} from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { templateBytes } from "@/server/services/accountRoom";
import { earliestLocalDay } from "@/server/services/purge";

/** Characters that stay of a longer title when a row loses its content: a title can't be empty. */
const SHORT_TITLE = 50;
const shortTitle = sql`left(${tasks.title}, ${SHORT_TITLE}::int)`;

const KINDS = Object.keys(DELETED_MAX) as (keyof typeof DELETED_MAX)[];

/**
 * The user's deleted tasks, series and labels, one row each, with what they take of every limit (a
 * column per kind). A deleted occurrence that still keeps its day free (`keeps_day`, see
 * `purgeDeleted`) can't be removed, so only what it can lose counts (of its title what is above
 * `SHORT_TITLE`): without that, such rows would use up the room of all others for good.
 */
const deletedRows = (userId: string, now: Date): SQL => sql`(
  with gone as materialized (
    select ${tasks.id} as id, ${tasks.deletedAt} as deleted_at,
      ${taskSeries.id} is not null as keeps_day,
      octet_length(${tasks.title}) - case when ${taskSeries.id} is null then 0
        else octet_length(${shortTitle}) end as title_bytes,
      coalesce(octet_length(${tasks.notes}), 0) as notes_bytes
    from ${tasks}
    left join ${taskSeries} on ${taskSeries.id} = ${tasks.seriesId}
      and ${taskSeries.deletedAt} is null
      and ${tasks.occurrenceDate} >= ${earliestLocalDay(now)}::date
    where ${tasks.userId} = ${userId} and ${tasks.deletedAt} is not null
  ), of_subtasks as (
    select gone.id, count(*) as amount, sum(octet_length(${subtasks.title})) as bytes
    from gone join ${subtasks} on ${subtasks.taskId} = gone.id
    group by gone.id
  ), of_links as (
    select gone.id, count(*) as amount
    from gone join ${taskLabels} on ${taskLabels.taskId} = gone.id
    group by gone.id
  )
  select 'task' as kind, gone.id, gone.deleted_at, gone.keeps_day,
    case when gone.keeps_day then 0 else 1 end as "tasks",
    coalesce(of_subtasks.amount, 0) as "subtasks",
    0 as "taskSeries",
    0 as "labels",
    coalesce(of_links.amount, 0) as "labelLinks",
    gone.title_bytes + gone.notes_bytes + coalesce(of_subtasks.bytes, 0) as "textBytes"
  from gone
  left join of_subtasks on of_subtasks.id = gone.id
  left join of_links on of_links.id = gone.id
  union all
  select 'series', ${taskSeries.id}, ${taskSeries.deletedAt}, false, 0, 0, 1, 0,
    (select count(*) from ${seriesLabels} where ${seriesLabels.seriesId} = ${taskSeries.id}),
    octet_length(${taskSeries.title}) + coalesce(octet_length(${taskSeries.notes}), 0)
      + ${templateBytes}
  from ${taskSeries}
  where ${taskSeries.userId} = ${userId} and ${taskSeries.deletedAt} is not null
  union all
  select 'label', ${labels.id}, ${labels.deletedAt}, false, 0, 0, 0, 1, 0, 0
  from ${labels}
  where ${labels.userId} = ${userId} and ${labels.deletedAt} is not null
) as deleted_rows`;

const column = (name: string) => sql.identifier(name);

async function isOverLimit(tx: Database, rows: SQL): Promise<boolean> {
  const over = KINDS.map((kind) => sql`coalesce(sum(${column(kind)}), 0) > ${DELETED_MAX[kind]}`);
  const [row] = await tx.select({ over: sql<boolean>`${or(...over)}` }).from(rows);
  return row.over;
}

/**
 * What doesn't fit when the newest deletions take their place first. Rows that keep a day come last,
 * so no other row has to go for them; what they lose, an edit of their series resets only for the
 * open, upcoming ones. The running totals include the rows that go in the same pass: of a limit,
 * everything older than the first row that doesn't fit goes too.
 */
async function rowsOverLimit(tx: Database, rows: SQL) {
  const total = (kind: string) => column(`${kind}_total`);
  const totals = KINDS.map((kind) => sql`sum(${column(kind)}) over newest_first as ${total(kind)}`);
  const found = await tx
    .select({
      kind: sql<"task" | "series" | "label">`kind`,
      id: sql<string>`id`,
      keepsDay: sql<boolean>`keeps_day`,
    })
    .from(
      sql`(
        select *, ${sql.join(totals, sql`, `)} from ${rows}
        window newest_first as (
          order by keeps_day, deleted_at desc, id desc rows unbounded preceding
        )
      ) as ranked`,
    )
    // Only a row that takes some of a limit helps to keep it.
    .where(
      or(
        ...KINDS.map((kind) =>
          and(sql`${column(kind)} > 0`, sql`${total(kind)} > ${DELETED_MAX[kind]}`),
        ),
      ),
    );
  const idsOf = (kind: string) => found.filter((row) => row.kind === kind).map((row) => row.id);
  return {
    taskIds: idsOf("task"),
    seriesIds: idsOf("series"),
    labelIds: idsOf("label"),
    keepDay: new Set(found.filter((row) => row.keepsDay).map((row) => row.id)),
  };
}

/** `inArray` with one parameter: a statement has room for 65,535, and this can be more ids. */
const among = (id: PgColumn, ids: string[]): SQL =>
  sql`${id} = any(${`{${ids.join(",")}}`}::uuid[])`;

/** `updated_at` in milliseconds, rounded up: a `Date` cuts the microseconds off. */
const changedAt = (table: typeof tasks | typeof taskSeries | typeof labels) =>
  sql<number>`ceil(extract(epoch from ${table.updatedAt}) * 1000)`.mapWith(Number);

/** Removes the rows that aren't locked and moves the reset marker of the changes feed. */
async function removeRows(
  tx: Database,
  userId: string,
  { taskIds, seriesIds, labelIds, keepDay }: Awaited<ReturnType<typeof rowsOverLimit>>,
): Promise<void> {
  let newest = 0;
  const remember = (removed: { changedAt: number }[]) => {
    for (const row of removed) newest = Math.max(newest, row.changedAt);
  };

  // A series can only go after its tasks, so those go with it.
  const lockedTasks = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, userId),
        isNotNull(tasks.deletedAt),
        or(among(tasks.id, taskIds), among(tasks.seriesId, seriesIds)),
      ),
    )
    .orderBy(tasks.id)
    .for("update", { skipLocked: true });
  const removable = lockedTasks.map((task) => task.id).filter((id) => !keepDay.has(id));
  const stripped = lockedTasks.map((task) => task.id).filter((id) => keepDay.has(id));
  if (removable.length > 0) {
    remember(
      await tx
        .delete(tasks)
        .where(among(tasks.id, removable))
        .returning({ changedAt: changedAt(tasks) }),
    );
  }
  if (stripped.length > 0) {
    await tx.delete(subtasks).where(among(subtasks.taskId, stripped));
    await tx.delete(taskLabels).where(among(taskLabels.taskId, stripped));
    // Nothing a client knows changes, so the feed must not report the row again.
    await tx
      .update(tasks)
      .set({ title: shortTitle, notes: null, updatedAt: sql`${tasks.updatedAt}` })
      .where(
        and(
          among(tasks.id, stripped),
          or(isNotNull(tasks.notes), sql`${tasks.title} <> ${shortTitle}`),
        ),
      );
  }

  for (const [table, ids] of [
    [taskSeries, seriesIds],
    [labels, labelIds],
  ] as const) {
    if (ids.length === 0) continue;
    const locked = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.userId, userId), isNotNull(table.deletedAt), among(table.id, ids)))
      .orderBy(table.id)
      .for("update", { skipLocked: true });
    if (locked.length === 0) continue;
    const ofSeries = tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.seriesId, taskSeries.id));
    remember(
      await tx
        .delete(table)
        .where(
          and(
            among(
              table.id,
              locked.map((row) => row.id),
            ),
            // The foreign key would change a task that is left (locked, or not deleted).
            table === taskSeries ? notExists(ofSeries) : undefined,
          ),
        )
        .returning({ changedAt: changedAt(table) }),
    );
  }

  if (newest === 0) return;
  const marker = new Date(newest).toISOString();
  // Never back; `greatest` ignores a marker that isn't set. Without settings no cursor is valid.
  await tx
    .update(appSettings)
    .set({
      dataResetAt: sql`greatest(${appSettings.dataResetAt}, ${marker}::timestamptz)`,
    })
    .where(eq(appSettings.userId, userId));
}

/** Postgres gave up waiting for a lock; Drizzle wraps the driver's error. */
const isLockTimeout = (error: unknown): boolean =>
  error instanceof Error &&
  ((error as Error & { code?: string }).code === "55P03" || isLockTimeout(error.cause));

/**
 * Removes the user's oldest deleted rows above `DELETED_MAX` (#664). For every write that adds to the
 * account, as the **last step of its transaction** and under the account lock: nothing may wait for a
 * lock afterwards, or another request that waits for the removed rows could deadlock with it. Not
 * after a restore, so that an Undo never removes other rows.
 *
 * It doesn't wait either: rows another request has locked stay until the next write. Should a
 * cascade still meet a lock, it gives up after 200 ms and the write itself goes through.
 */
export async function trimDeleted(tx: Database, userId: string, now = new Date()): Promise<void> {
  const rows = deletedRows(userId, now);
  if (!(await isOverLimit(tx, rows))) return;
  const over = await rowsOverLimit(tx, rows);
  try {
    await tx.transaction(async (savepoint) => {
      await savepoint.execute(sql`set local lock_timeout = '200ms'`);
      await removeRows(savepoint, userId, over);
      await savepoint.execute(sql`set local lock_timeout to default`);
    });
  } catch (error) {
    if (!isLockTimeout(error)) throw error;
  }
}
