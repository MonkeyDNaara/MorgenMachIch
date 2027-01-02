import "server-only";
import { and, asc, eq, isNotNull, isNull, type SQL } from "drizzle-orm";
import { isBacklogTask, planBacklogReorder } from "@/lib/domain/backlog";
import { NewTaskSchema, TaskSchema, type NewTask, type Subtask, type Task } from "@/lib/types";
import { labels, subtasks, taskLabels, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { pagedChanges, type Changes, type FeedPageInput } from "@/server/services/changes";
import { accountRoom, lockAccount, taskSize } from "@/server/services/accountRoom";
import type { ServiceContext } from "@/server/services/context";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import {
  parseRows,
  rowToTask,
  subtasksToRows,
  taskToRow,
  type SubtaskRow,
} from "@/server/services/mappers";
import { occurrenceServices } from "@/server/services/occurrences";
import { checkLabelIds, isUuid, lockUserScope } from "@/server/services/shared";
import { trimDeleted } from "@/server/services/trimDeleted";

/** Fields callers may change after creation. */
export type TaskPatch = Partial<Omit<Task, "id" | "createdAt" | "updatedAt">>;

/** Task services (#406). */
export function taskServices(ctx: ServiceContext) {
  const { db, userId, source } = ctx;
  const live = and(eq(tasks.userId, userId), isNull(tasks.deletedAt));

  /**
   * The user's live tasks matching `where`, oldest first, with their labels and subtasks:
   * three queries for any number of tasks (no N+1). Label ids come in label order
   * (oldest label first) — the link table has no position of its own. Links to a deleted label
   * can be left over and are skipped (#612).
   */
  async function loadTasks(tx: Database, where?: SQL): Promise<Task[]> {
    const condition = where ? and(live, where) : live;
    const rows = await tx
      .select()
      .from(tasks)
      .where(condition)
      .orderBy(asc(tasks.createdAt), asc(tasks.id));
    if (rows.length === 0) return [];

    const links = await tx
      .select({ taskId: taskLabels.taskId, labelId: taskLabels.labelId })
      .from(taskLabels)
      .innerJoin(tasks, eq(tasks.id, taskLabels.taskId))
      .innerJoin(labels, and(eq(labels.id, taskLabels.labelId), isNull(labels.deletedAt)))
      .where(condition)
      .orderBy(asc(labels.createdAt), asc(labels.id));
    const subtaskRows = await tx
      .select({ subtask: subtasks })
      .from(subtasks)
      .innerJoin(tasks, eq(tasks.id, subtasks.taskId))
      .where(condition);

    const labelIdsOf = new Map<string, string[]>();
    for (const { taskId, labelId } of links) {
      labelIdsOf.set(taskId, [...(labelIdsOf.get(taskId) ?? []), labelId]);
    }
    const subtasksOf = new Map<string, SubtaskRow[]>();
    for (const { subtask } of subtaskRows) {
      subtasksOf.set(subtask.taskId, [...(subtasksOf.get(subtask.taskId) ?? []), subtask]);
    }
    return parseRows(
      TaskSchema,
      "task",
      rows.map((row) => rowToTask(row, labelIdsOf.get(row.id) ?? [], subtasksOf.get(row.id) ?? [])),
    );
  }

  async function loadTask(tx: Database, id: string): Promise<Task | undefined> {
    return isUuid(id) ? (await loadTasks(tx, eq(tasks.id, id)))[0] : undefined;
  }

  /** Makes a parallel change of the same task wait, so the next read sees what it stored (#601). */
  async function lockTask(tx: Database, id: string): Promise<void> {
    if (!isUuid(id)) return;
    await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(live, eq(tasks.id, id)))
      .for("update");
  }

  async function writeLabelLinks(tx: Database, taskId: string, labelIds: string[]) {
    await tx.delete(taskLabels).where(eq(taskLabels.taskId, taskId));
    if (labelIds.length > 0) {
      await tx.insert(taskLabels).values(labelIds.map((labelId) => ({ taskId, labelId })));
    }
  }

  /** Replaces the task's subtasks; fresh `sort_order` keys keep the array order. */
  async function writeSubtasks(tx: Database, taskId: string, list: Subtask[]) {
    const ids = list.map((subtask) => subtask.id);
    const invalid = list.findIndex(
      (subtask, i) => !isUuid(subtask.id) || ids.indexOf(subtask.id) !== i,
    );
    if (invalid !== -1) {
      throw new ValidationError("task", [
        { path: `subtasks.${invalid}.id`, message: "Subtask ids must be unique uuids" },
      ]);
    }
    await tx.delete(subtasks).where(eq(subtasks.taskId, taskId));
    if (list.length > 0) await tx.insert(subtasks).values(subtasksToRows(taskId, userId, list));
  }

  /** Tops up series occurrences first, at most once per local day (#312). */
  async function getTasks(): Promise<Task[]> {
    await occurrenceServices(ctx).ensureOccurrences();
    return loadTasks(db);
  }

  /**
   * Changes feed (#456): tasks changed or deleted after `updatedSince`, with subtasks and
   * `labelIds` like `getTasks`. Tops up occurrences first, so a new day's tasks show up.
   */
  async function listTaskChanges(
    updatedSince: string,
    now: Date = new Date(),
    page: FeedPageInput = {},
  ): Promise<Changes<Task>> {
    await occurrenceServices(ctx).ensureOccurrences(now);
    return pagedChanges({
      db,
      table: tasks,
      userId,
      updatedSince,
      now,
      page,
      load: (where) => loadTasks(db, where),
    });
  }

  async function getTask(id: string): Promise<Task | undefined> {
    return loadTask(db, id);
  }

  async function createTask(input: NewTask): Promise<Task> {
    const parsed = NewTaskSchema.safeParse(input);
    if (!parsed.success) throw new ValidationError("task", parsed.error);
    if (parsed.data.seriesId !== null) {
      throw new ValidationError("task", [
        { path: "seriesId", message: "Occurrences are created by their series" },
      ]);
    }
    const now = new Date().toISOString();
    const task: Task = {
      ...parsed.data,
      id: crypto.randomUUID(),
      status: "open",
      completedAt: null,
      sortOrder: null, // new tasks land at the bottom of the Backlog (#75)
      createdAt: now,
      updatedAt: now,
    };
    return db.transaction(async (tx) => {
      const room = await accountRoom(tx, userId);
      const labelIds = await checkLabelIds(tx, userId, task.labelIds);
      room.take(taskSize({ ...task, labelIds }));
      await tx.insert(tasks).values(taskToRow(task, { userId, source }));
      await writeSubtasks(tx, task.id, task.subtasks);
      await writeLabelLinks(tx, task.id, labelIds);
      await trimDeleted(tx, userId);
      return (await loadTask(tx, task.id)) as Task;
    });
  }

  /**
   * Plus the rules the schema leaves to code: `completedAt` belongs to the
   * server (set when a task becomes done, kept while it stays done, cleared otherwise),
   * and `seriesId` can't change here — detaching is a series operation (#407).
   */
  async function updateTask(id: string, patch: TaskPatch): Promise<Task> {
    return db.transaction(async (tx) => {
      // Only these can add to a limit (#657); completing or moving a task doesn't wait.
      const sizeMayChange = [patch.title, patch.notes, patch.subtasks, patch.labelIds].some(
        (value) => value !== undefined,
      );
      if (sizeMayChange) await lockAccount(tx, userId);
      await lockTask(tx, id);
      const current = await loadTask(tx, id);
      if (!current) throw new NotFoundError("task", id);
      const changes = Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      ) as TaskPatch;
      if ("seriesId" in changes && changes.seriesId !== current.seriesId) {
        throw new ValidationError("task", [
          { path: "seriesId", message: "A task can't move to another series" },
        ]);
      }
      const status = changes.status ?? current.status;
      const result = TaskSchema.safeParse({
        ...current,
        ...changes,
        id: current.id,
        seriesId: current.seriesId,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
        completedAt:
          status !== "done"
            ? null
            : current.status === "done"
              ? current.completedAt
              : new Date().toISOString(),
      });
      if (!result.success) throw new ValidationError("task", result.error);
      const next = result.data;

      const labelIds =
        changes.labelIds === undefined
          ? current.labelIds
          : await checkLabelIds(tx, userId, next.labelIds);
      let grows = false;
      if (sizeMayChange) {
        const [was, will] = [taskSize(current), taskSize({ ...next, labelIds })];
        const growth = {
          subtasks: will.subtasks - was.subtasks,
          labelLinks: will.labelLinks - was.labelLinks,
          textBytes: will.textBytes - was.textBytes,
        };
        grows = Object.values(growth).some((more) => more > 0);
        if (grows) (await accountRoom(tx, userId)).take(growth);
      }

      if (changes.labelIds !== undefined) await writeLabelLinks(tx, id, labelIds);
      if (changes.subtasks !== undefined) await writeSubtasks(tx, id, next.subtasks);

      const row = taskToRow(next, { userId, source });
      await tx
        .update(tasks)
        .set({
          title: row.title,
          notes: row.notes,
          status: row.status,
          priority: row.priority,
          dueDate: row.dueDate,
          allDay: row.allDay,
          completedAt: row.completedAt,
          sortOrder: row.sortOrder,
          updatedAt: row.updatedAt,
        })
        .where(and(live, eq(tasks.id, id)));
      if (grows) await trimDeleted(tx, userId);
      return (await loadTask(tx, id)) as Task;
    });
  }

  /** Soft delete: subtasks and links stay with the row, reads skip it. */
  async function deleteTask(id: string): Promise<void> {
    if (!isUuid(id)) throw new NotFoundError("task", id);
    const now = new Date();
    const deleted = await db
      .update(tasks)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(live, eq(tasks.id, id)))
      .returning({ id: tasks.id });
    if (deleted.length === 0) throw new NotFoundError("task", id);
  }

  /**
   * Undoes a soft delete (#550, the Undo of the delete toast): the same row comes back with its
   * status, subtasks, labels and order. 404 for a task that isn't deleted or isn't the user's,
   * and for a series occurrence — those come back through their series, never one by one.
   * It counts like a new task (#657), but doesn't remove other deleted rows (#664).
   */
  async function restoreTask(id: string): Promise<Task> {
    if (!isUuid(id)) throw new NotFoundError("task", id);
    return db.transaction(async (tx) => {
      const room = await accountRoom(tx, userId);
      const [restored] = await tx
        .update(tasks)
        .set({ deletedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(tasks.userId, userId),
            eq(tasks.id, id),
            isNotNull(tasks.deletedAt),
            isNull(tasks.seriesId),
          ),
        )
        .returning({ title: tasks.title, notes: tasks.notes });
      if (!restored) throw new NotFoundError("task", id);
      const list = await tx
        .select({ title: subtasks.title })
        .from(subtasks)
        .where(eq(subtasks.taskId, id));
      const links = await tx
        .select({ labelId: taskLabels.labelId })
        .from(taskLabels)
        .where(eq(taskLabels.taskId, id));
      const labelIds = links.map((link) => link.labelId);
      room.take(taskSize({ ...restored, subtasks: list, labelIds }));
      return (await loadTask(tx, id)) as Task;
    });
  }

  /**
   * Moves a Backlog task between two neighbours (#75) — `planBacklogReorder` decides the
   * keys, written in one transaction. A per-user lock keeps two drags at the same moment
   * from computing the same key.
   */
  async function reorderBacklogTask(
    id: string,
    prevId: string | null,
    nextId: string | null,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      await lockUserScope(tx, "backlog", userId);
      const backlog = (
        await loadTasks(
          tx,
          and(eq(tasks.status, "open"), isNull(tasks.dueDate), isNull(tasks.seriesId)),
        )
      ).filter(isBacklogTask);
      let keys: Map<string, string>;
      try {
        keys = planBacklogReorder(backlog, id, prevId, nextId);
      } catch (error) {
        throw new ValidationError("reorder", [
          { path: "id", message: error instanceof Error ? error.message : String(error) },
        ]);
      }
      const now = new Date();
      for (const [taskId, sortOrder] of keys) {
        await tx
          .update(tasks)
          .set({ sortOrder, updatedAt: now })
          .where(and(live, eq(tasks.id, taskId)));
      }
    });
  }

  return {
    getTasks,
    listTaskChanges,
    getTask,
    createTask,
    updateTask,
    deleteTask,
    restoreTask,
    reorderBacklogTask,
  };
}
