import "server-only";
import { and, asc, count, eq, inArray, isNull, notInArray, type SQL } from "drizzle-orm";
import type { BackupData } from "@/lib/domain/backup";
import { ACCOUNT_MAX, DASHBOARD_MAX } from "@/lib/constants/limits";
import { NOTES_MAX } from "@/lib/types/api";
import { localDayIn } from "@/lib/domain/occurrencePlan";
import { IsoDateTimeSchema, type Task } from "@/lib/types";
import { BACKUP_DASHBOARD_KINDS, BackupDashboardEntrySchema } from "@/lib/types/dashboard";
import {
  appSettings,
  dashboardEntries,
  exercises,
  labels,
  seriesLabels,
  subtasks,
  taskLabels,
  taskSeries,
  tasks,
  trainings,
  workouts,
} from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { lockAccount, seriesSize, taskSize } from "@/server/services/accountRoom";
import type { ServiceContext } from "@/server/services/context";
import { ValidationError } from "@/server/services/errors";
import { labelServices } from "@/server/services/labels";
import {
  labelToRow,
  parseRows,
  rowToDashboardEntry,
  seriesToRow,
  subtasksToRows,
  taskToRow,
  type SubtaskInsert,
  type TaskInsert,
} from "@/server/services/mappers";
import { occurrenceServices } from "@/server/services/occurrences";
import { seriesServices } from "@/server/services/series";
import { settingsServices } from "@/server/services/settings";
import { chunks, DASHBOARD_LOCK, lockUserScope } from "@/server/services/shared";
import { taskServices } from "@/server/services/tasks";
import { loggableError } from "@/server/db/loggableError";

export type DataCounts = {
  tasks: number;
  taskSeries: number;
  labels: number;
  /** Reviews, learning, notes and important items: what a backup holds (#426). */
  dashboardEntries: number;
  /** Suggestions and waiting items: only "Delete all data" removes them. */
  dashboardItems: number;
};
export type TrainingCounts = { trainings: number; workouts: number; exercises: number };

/** done > skipped > open: which of two occurrences on the same day keeps the slot. */
const STATUS_RANK: Record<Task["status"], number> = { done: 0, skipped: 1, open: 2 };

/** Same cap as `parseBackup`'s message list. */
const MAX_PROBLEMS = 20;

/** Rows one import may carry (#544): what an account may hold (#657, #674). */
export const IMPORT_MAX = {
  tasks: ACCOUNT_MAX.tasks,
  subtasks: ACCOUNT_MAX.subtasks,
  taskSeries: ACCOUNT_MAX.taskSeries,
  labels: ACCOUNT_MAX.labels,
  labelLinks: ACCOUNT_MAX.labelLinks,
  dashboardEntries: DASHBOARD_MAX.entries,
} as const;

/** The domain rule (#548); `parseBackup` has already normalised older forms. */
const isDate = (value: string) => IsoDateTimeSchema.safeParse(value).success;

/**
 * What `parseBackup` doesn't check but the server import needs (#460, #544):
 *
 * - **Dates:** the import turns them into `Date`s for Postgres and the user's local day — an
 *   unparsable one would end in a 500. `parseBackup` already rejects them (#548); this is the
 *   same rule again for callers that pass `BackupData` directly.
 * - **Caps:** at most `IMPORT_MAX` rows per kind and notes up to `NOTES_MAX` characters, the
 *   limit of the API bodies; no more text than an account may hold (#657).
 *
 * Every problem becomes a message (capped like `parseBackup`), so the answer is a 422.
 */
export function backupProblems(data: BackupData): string[] {
  const errors: string[] = [];
  const sizes = [...data.tasks.map(taskSize), ...data.taskSeries.map(seriesSize)];
  const kinds = [
    ["tasks", "tasks", data.tasks.length],
    ["subtasks", "subtasks", data.tasks.reduce((sum, task) => sum + task.subtasks.length, 0)],
    ["series", "taskSeries", data.taskSeries.length],
    ["labels", "labels", data.labels.length],
    [
      "labels on tasks and series",
      "labelLinks",
      sizes.reduce((sum, size) => sum + size.labelLinks, 0),
    ],
    ["dashboard entries", "dashboardEntries", data.dashboardEntries?.length ?? 0],
  ] as const;
  for (const [word, kind, length] of kinds) {
    if (length > IMPORT_MAX[kind]) {
      errors.push(`The backup has ${length} ${word}; at most ${IMPORT_MAX[kind]} can be imported.`);
    }
  }
  if (sizes.reduce((sum, size) => sum + size.textBytes, 0) > ACCOUNT_MAX.textBytes) {
    errors.push("The backup has more than 5 MB of text in titles, subtasks and notes.");
  }
  const check = (name: string, field: string, value: string | null) => {
    if (value !== null && !isDate(value)) errors.push(`${name} has an invalid ${field}.`);
  };
  const checkNotes = (name: string, notes: string | undefined) => {
    if (notes !== undefined && notes.length > NOTES_MAX) {
      errors.push(`${name} has notes longer than ${NOTES_MAX} characters.`);
    }
  };
  for (const task of data.tasks) {
    const name = `Task "${task.title}"`;
    check(name, "dueDate", task.dueDate);
    check(name, "completedAt", task.completedAt);
    check(name, "createdAt", task.createdAt);
    check(name, "updatedAt", task.updatedAt);
    checkNotes(name, task.notes);
  }
  for (const series of data.taskSeries) {
    const name = `Series "${series.title}"`;
    check(name, "startDate", series.startDate);
    check(name, "createdAt", series.createdAt);
    check(name, "updatedAt", series.updatedAt);
    checkNotes(name, series.notes);
  }
  for (const label of data.labels) check(`Label "${label.name}"`, "createdAt", label.createdAt);
  check("The settings", "statsSince", data.settings.statsSince);

  if (errors.length <= MAX_PROBLEMS) return errors;
  return [...errors.slice(0, MAX_PROBLEMS), `…and ${errors.length - MAX_PROBLEMS} more problems.`];
}

/** Backup services (#408). */
export function backupServices(ctx: ServiceContext) {
  const { db, userId } = ctx;
  /** Suggestions and waiting items are replaced daily, so no backup contains them (#426). */
  const backedUpEntries = and(
    eq(dashboardEntries.userId, userId),
    inArray(dashboardEntries.kind, BACKUP_DASHBOARD_KINDS),
  );

  /**
   * Everything the user has, in the backup shape: soft-deleted rows
   * aren't exported, and neither is the time zone. One repeatable-read transaction, so the
   * tables are a consistent snapshot.
   */
  async function exportAll(): Promise<BackupData> {
    await occurrenceServices(ctx).ensureOccurrences();
    return db.transaction(
      async (tx) => {
        const txCtx = { ...ctx, db: tx };
        const [taskList, seriesList, labelList, settings] = await Promise.all([
          taskServices(txCtx).getTasks(),
          seriesServices(txCtx).listTaskSeries(),
          labelServices(txCtx).getLabels(),
          settingsServices(txCtx).getSettings(),
        ]);
        const entryRows = await tx
          .select()
          .from(dashboardEntries)
          .where(and(backedUpEntries, isNull(dashboardEntries.deletedAt)))
          .orderBy(asc(dashboardEntries.date), asc(dashboardEntries.createdAt));
        return {
          tasks: taskList,
          taskSeries: seriesList,
          labels: labelList,
          settings: { id: "app", statsSince: settings.statsSince },
          dashboardEntries: parseRows(
            BackupDashboardEntrySchema,
            "dashboard entry",
            entryRows.map(rowToDashboardEntry),
          ),
        };
      },
      { isolationLevel: "repeatable read" },
    );
  }

  type CountedTable =
    | typeof tasks
    | typeof taskSeries
    | typeof labels
    | typeof trainings
    | typeof workouts
    | typeof exercises
    | typeof dashboardEntries;

  async function countLive(table: CountedTable, filter?: SQL): Promise<number> {
    const [{ value }] = await db
      .select({ value: count() })
      .from(table)
      .where(and(eq(table.userId, userId), isNull(table.deletedAt), filter));
    return value;
  }

  /**
   * Counts of what the user sees (soft-deleted rows don't count). One after another: parallel
   * queries outside a transaction would take a pool connection each (#618).
   */
  async function getDataCounts(): Promise<DataCounts> {
    return {
      tasks: await countLive(tasks),
      taskSeries: await countLive(taskSeries),
      labels: await countLive(labels),
      dashboardEntries: await countLive(
        dashboardEntries,
        inArray(dashboardEntries.kind, BACKUP_DASHBOARD_KINDS),
      ),
      dashboardItems: await countLive(
        dashboardEntries,
        notInArray(dashboardEntries.kind, BACKUP_DASHBOARD_KINDS),
      ),
    };
  }

  /** The same for the training data (#597), which the backup doesn't contain. */
  async function getTrainingCounts(): Promise<TrainingCounts> {
    return {
      trainings: await countLive(trainings),
      workouts: await countLive(workouts),
      exercises: await countLive(exercises),
    };
  }

  /**
   * Hard delete of what a backup contains (tombstones included); subtasks and links cascade.
   * The import uses it too, so training data must not be deleted here (#597).
   */
  async function wipe(tx: Database, statsSince: Date | null) {
    await tx.delete(tasks).where(eq(tasks.userId, userId));
    await tx.delete(taskSeries).where(eq(taskSeries.userId, userId));
    await tx.delete(labels).where(eq(labels.userId, userId));
    await tx
      .update(appSettings)
      .set({ statsSince, occurrencesGeneratedOn: null, updatedAt: new Date() })
      .where(eq(appSettings.userId, userId));
  }

  /**
   * Remembers the hard delete, so the changes feed refuses older cursors (#412). Runs last in
   * the transaction: a feed read shortly before the commit must not get a cursor after it.
   */
  async function markReset(tx: Database, reset: "data" | "all") {
    const now = new Date();
    await tx
      .update(appSettings)
      .set({ dataResetAt: now, ...(reset === "all" ? { trainingResetAt: now } : {}) })
      .where(eq(appSettings.userId, userId));
  }

  /**
   * Wipes every task, series, label, dashboard entry, training, session and exercise of the user (#597) — a
   * **hard** delete, the one exception to soft delete (the user asked for it to be gone). The
   * settings row stays with its time zone; the stats start date is reset (#226).
   */
  async function deleteAllData(): Promise<void> {
    await db.transaction(async (tx) => {
      // Same order as the import; a run at the same moment can't leave an entry behind.
      await lockUserScope(tx, DASHBOARD_LOCK, userId);
      await wipe(tx, null);
      await tx.delete(dashboardEntries).where(eq(dashboardEntries.userId, userId));
      // Sets and the exercises of a training cascade.
      await tx.delete(workouts).where(eq(workouts.userId, userId));
      await tx.delete(trainings).where(eq(trainings.userId, userId));
      await tx.delete(exercises).where(eq(exercises.userId, userId));
      await markReset(tx, "all");
    });
  }

  /**
   * Replaces the user's tasks, series and labels with a backup, atomically: a failure leaves
   * the old data exactly as it was. Training data isn't part of a backup, so it stays (#597);
   * so do suggestions, waiting items and, with a file before v4, all dashboard entries (#426).
   *
   * - `data` must come from `parseBackup` (rows, references) — the route parses the body once
   *   and hands the result over (#544); here only `backupProblems` (dates, caps) runs.
   * - Every row gets a **fresh uuid**, references are rewritten through one map: the
   *   public demo file can be imported by any number of accounts, and old non-uuid ids
   *   don't matter.
   * - `occurrence_date` comes from the due date in the user's time zone. One occurrence
   *   per series and day keeps the slot (done > skipped > open); duplicates and series
   *   tasks without a due date become standalone tasks, so nothing is lost.
   * - `source = import`; `completedAt`, timestamps and order keys are kept as they are.
   *
   * Afterwards occurrences are topped up, best effort (the next `getTasks` catches up).
   */
  async function importAll(data: BackupData, now: Date = new Date()): Promise<void> {
    const backup = data;
    const problems = backupProblems(backup);
    if (problems.length > 0) {
      throw new ValidationError(
        "backup",
        problems.map((message) => ({ path: "", message })),
      );
    }

    const [settingsRow] = await db
      .select({ timeZone: appSettings.timeZone })
      .from(appSettings)
      .where(eq(appSettings.userId, userId));
    if (!settingsRow) {
      throw new ValidationError("backup", [
        { path: "timeZone", message: "Save the time zone in the settings first" },
      ]);
    }
    const { timeZone } = settingsRow;

    const newId = new Map<string, string>();
    const remap = (id: string) => {
      if (!newId.has(id)) newId.set(id, crypto.randomUUID());
      return newId.get(id) as string;
    };
    const owner = { userId, source: "import" as const };
    // Imported rows changed *now*: with the file's `updatedAt` the changes feed (#456)
    // would never report them. `createdAt` keeps the history.
    const importedAt = new Date();

    // One occurrence per series and local day keeps its series.
    const slotOwner = new Map<string, Task>();
    for (const task of backup.tasks) {
      if (task.seriesId === null || task.dueDate === null) continue;
      const key = `${task.seriesId}|${localDayIn(timeZone, new Date(task.dueDate))}`;
      const holder = slotOwner.get(key);
      const better =
        !holder ||
        STATUS_RANK[task.status] < STATUS_RANK[holder.status] ||
        (STATUS_RANK[task.status] === STATUS_RANK[holder.status] &&
          task.createdAt < holder.createdAt);
      if (better) slotOwner.set(key, task);
    }
    const keepsSeries = new Set([...slotOwner.values()].map((task) => task.id));

    const labelRows = backup.labels.map((label) => ({
      ...labelToRow({ ...label, id: remap(label.id) }, owner),
      updatedAt: importedAt,
    }));
    const seriesRows = backup.taskSeries.map((series) => ({
      ...seriesToRow({ ...series, id: remap(series.id) }, owner),
      updatedAt: importedAt,
    }));
    const seriesLabelRows = backup.taskSeries.flatMap((series) =>
      series.labelIds.map((labelId) => ({ seriesId: remap(series.id), labelId: remap(labelId) })),
    );
    const taskRows: TaskInsert[] = [];
    const subtaskRows: SubtaskInsert[] = [];
    const taskLabelRows: { taskId: string; labelId: string }[] = [];
    for (const task of backup.tasks) {
      const id = remap(task.id);
      const inSeries = task.seriesId !== null && keepsSeries.has(task.id);
      taskRows.push({
        ...taskToRow(
          { ...task, id, seriesId: inSeries ? remap(task.seriesId as string) : null },
          owner,
          inSeries ? localDayIn(timeZone, new Date(task.dueDate as string)) : null,
        ),
        updatedAt: importedAt,
      });
      subtaskRows.push(
        ...subtasksToRows(
          id,
          userId,
          task.subtasks.map((subtask) => ({ ...subtask, id: crypto.randomUUID() })),
        ),
      );
      taskLabelRows.push(
        ...task.labelIds.map((labelId) => ({ taskId: id, labelId: remap(labelId) })),
      );
    }

    const entryRows = backup.dashboardEntries?.map((entry) => ({
      ...entry,
      id: crypto.randomUUID(),
      userId,
      createdAt: new Date(entry.createdAt),
      updatedAt: new Date(entry.updatedAt),
    }));

    await db.transaction(async (tx) => {
      // Before the tasks: a decision takes this lock first and a task second.
      await lockUserScope(tx, DASHBOARD_LOCK, userId);
      // A task created at the same moment must not come on top of a full backup (#657).
      await lockAccount(tx, userId);
      await wipe(tx, backup.settings.statsSince ? new Date(backup.settings.statsSince) : null);
      for (const rows of chunks(labelRows)) await tx.insert(labels).values(rows);
      for (const rows of chunks(seriesRows)) await tx.insert(taskSeries).values(rows);
      for (const rows of chunks(seriesLabelRows)) await tx.insert(seriesLabels).values(rows);
      for (const rows of chunks(taskRows)) await tx.insert(tasks).values(rows);
      for (const rows of chunks(subtaskRows)) await tx.insert(subtasks).values(rows);
      for (const rows of chunks(taskLabelRows)) await tx.insert(taskLabels).values(rows);
      if (entryRows) {
        await tx.delete(dashboardEntries).where(backedUpEntries);
        for (const rows of chunks(entryRows)) await tx.insert(dashboardEntries).values(rows);
      }
      await markReset(tx, "data");
    });

    try {
      await occurrenceServices(ctx).generateOccurrences(now);
    } catch (error) {
      console.warn(
        "Imported the backup, but topping up recurring occurrences failed",
        loggableError(error),
      );
    }
  }

  return { exportAll, getDataCounts, getTrainingCounts, importAll, deleteAllData };
}
