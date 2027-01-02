import "server-only";
import { and, count, eq, isNull, sql, type SQL } from "drizzle-orm";
import { ACCOUNT_MAX } from "@/lib/constants/limits";
import { labels, seriesLabels, subtasks, taskLabels, tasks, taskSeries } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { ConflictError } from "@/server/services/errors";
import { lockUserScope } from "@/server/services/shared";

type Kind = keyof typeof ACCOUNT_MAX;
type Usage = Record<Kind, number>;
/** What a write adds; negative or missing is no growth. */
export type Growth = Partial<Usage>;

const KINDS = Object.keys(ACCOUNT_MAX) as Kind[];

const LIMIT_TEXT: Record<Kind, string> = {
  tasks: "5,000 tasks",
  subtasks: "20,000 subtasks",
  taskSeries: "500 series",
  labels: "200 labels",
  labelLinks: "20,000 labels on tasks and series",
  textBytes: "5 MB of text in titles, subtasks and notes",
};

const full = (kind: Kind) =>
  new ConflictError(
    `Your account is full: at most ${LIMIT_TEXT[kind]}. Delete something to make room.`,
  );

/** The UTF-8 size of a text, like `octet_length` in Postgres. */
export const bytes = (text: string | null | undefined) => Buffer.byteLength(text ?? "", "utf8");

type Texts = { title: string; notes?: string | null };
const titlesSize = (list: { title: string }[]) =>
  list.reduce((sum, { title }) => sum + bytes(title), 0);

/** The room a task takes. */
export const taskSize = (task: Texts & { subtasks: { title: string }[]; labelIds: string[] }) => ({
  tasks: 1,
  subtasks: task.subtasks.length,
  labelLinks: task.labelIds.length,
  textBytes: bytes(task.title) + bytes(task.notes) + titlesSize(task.subtasks),
});

type SeriesContent = Texts & { subtaskTemplate: { title: string }[]; labelIds: string[] };
/** The room a series takes, without its tasks. */
export const seriesSize = (series: SeriesContent) => ({
  taskSeries: 1,
  labelLinks: series.labelIds.length,
  textBytes: bytes(series.title) + bytes(series.notes) + titlesSize(series.subtaskTemplate),
});
/** The room each task of a series takes. */
export const occurrenceSize = (series: SeriesContent) =>
  taskSize({
    title: series.title,
    notes: series.notes,
    subtasks: series.subtaskTemplate,
    labelIds: series.labelIds,
  });

/** The text in a series' subtask template, for a query on `task_series`. */
export const templateBytes = sql`(select coalesce(sum(octet_length(item->>'title')), 0) from jsonb_array_elements(${taskSeries.subtaskTemplate}) item)`;

/**
 * What the user's rows that aren't deleted take, in one query. A link to a deleted label can be left
 * over (#612) and counts as long as it is stored.
 */
async function readUsage(tx: Database, userId: string): Promise<Usage> {
  const sum = (size: SQL) => sql<number>`coalesce(sum(${size}), 0)`.mapWith(Number);
  const liveTasks = and(eq(tasks.userId, userId), isNull(tasks.deletedAt));
  // octet_length reads the stored size, so long notes aren't loaded.
  const ofTasks = tx
    .select({
      rows: count().as("task_rows"),
      text: sum(sql`octet_length(${tasks.title}) + coalesce(octet_length(${tasks.notes}), 0)`).as(
        "task_text",
      ),
    })
    .from(tasks)
    .where(liveTasks)
    .as("of_tasks");
  const ofSubtasks = tx
    .select({
      rows: count().as("subtask_rows"),
      text: sum(sql`octet_length(${subtasks.title})`).as("subtask_text"),
    })
    .from(subtasks)
    .innerJoin(tasks, eq(tasks.id, subtasks.taskId))
    .where(liveTasks)
    .as("of_subtasks");
  const ofTaskLabels = tx
    .select({ rows: count().as("task_label_rows") })
    .from(taskLabels)
    .innerJoin(tasks, eq(tasks.id, taskLabels.taskId))
    .where(liveTasks)
    .as("of_task_labels");
  const liveSeries = and(eq(taskSeries.userId, userId), isNull(taskSeries.deletedAt));
  const ofSeries = tx
    .select({
      rows: count().as("series_rows"),
      text: sum(
        sql`octet_length(${taskSeries.title}) + coalesce(octet_length(${taskSeries.notes}), 0) + ${templateBytes}`,
      ).as("series_text"),
    })
    .from(taskSeries)
    .where(liveSeries)
    .as("of_series");
  const ofSeriesLabels = tx
    .select({ rows: count().as("series_label_rows") })
    .from(seriesLabels)
    .innerJoin(taskSeries, eq(taskSeries.id, seriesLabels.seriesId))
    .where(liveSeries)
    .as("of_series_labels");
  const ofLabels = tx
    .select({ rows: count().as("label_rows") })
    .from(labels)
    .where(and(eq(labels.userId, userId), isNull(labels.deletedAt)))
    .as("of_labels");

  const [row] = await tx
    .select({
      tasks: ofTasks.rows,
      subtasks: ofSubtasks.rows,
      taskSeries: ofSeries.rows,
      labels: ofLabels.rows,
      onTasks: ofTaskLabels.rows,
      onSeries: ofSeriesLabels.rows,
      taskText: ofTasks.text,
      subtaskText: ofSubtasks.text,
      seriesText: ofSeries.text,
    })
    .from(ofTasks)
    .crossJoin(ofSubtasks)
    .crossJoin(ofSeries)
    .crossJoin(ofLabels)
    .crossJoin(ofTaskLabels)
    .crossJoin(ofSeriesLabels);
  const { taskText, subtaskText, seriesText, onTasks, onSeries, ...rows } = row;
  return {
    ...rows,
    labelLinks: onTasks + onSeries,
    textBytes: taskText + subtaskText + seriesText,
  };
}

/**
 * Makes other writes that let this account grow wait until this transaction ends (#657), so two
 * of them can't take the last place together. **Before every row lock and the locks `series` and
 * `labels`**, after `DASHBOARD_LOCK`: another order can deadlock. Writes that can't grow don't
 * need it, except deleting a series (#664, `softDeleteSeries`).
 */
export const lockAccount = (tx: Database, userId: string) => lockUserScope(tx, "account", userId);

/**
 * The room left in the account (#657), for a write that adds something. Takes the account lock
 * (see `lockAccount`, also for the order) and keeps count of what this write adds. A write that did
 * add something (`grew`) ends with `trimDeleted` (#664), except a restore. An account
 * above a limit can still do everything that doesn't add to that limit.
 */
export async function accountRoom(tx: Database, userId: string) {
  await lockAccount(tx, userId);
  const before = await readUsage(tx, userId);
  let used = before;
  let grew = false;

  const add = (growth: Growth, times = 1) => {
    used = { ...used };
    grew ||= times > 0 && KINDS.some((kind) => (growth[kind] ?? 0) > 0);
    for (const kind of KINDS) used[kind] += (growth[kind] ?? 0) * times;
  };

  return {
    add,
    /** Whether this write added something so far; shortening and deleting don't count. */
    get grew() {
      return grew;
    },
    /** Adds `growth`, or refuses the write with a 409 that names the limit. */
    take(growth: Growth) {
      for (const kind of KINDS) {
        const more = growth[kind] ?? 0;
        if (more > 0 && used[kind] + more > ACCOUNT_MAX[kind]) throw full(kind);
      }
      add(growth);
    },
    /** How many things of this size still fit. */
    howMany(size: Growth): number {
      const fits = KINDS.filter((kind) => (size[kind] ?? 0) > 0).map((kind) =>
        Math.floor((ACCOUNT_MAX[kind] - used[kind]) / (size[kind] as number)),
      );
      return Math.max(0, Math.min(...fits));
    },
    /** Counts again after a write on many rows; 409 if that pushed the account above a limit. */
    async recount() {
      used = await readUsage(tx, userId);
      grew ||= KINDS.some((kind) => used[kind] > before[kind]);
      const over = KINDS.find(
        (kind) => used[kind] > ACCOUNT_MAX[kind] && used[kind] > before[kind],
      );
      if (over) throw full(over);
    },
  };
}
export type AccountRoom = Awaited<ReturnType<typeof accountRoom>>;
