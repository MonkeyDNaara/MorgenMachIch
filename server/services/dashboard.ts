import "server-only";
import {
  and,
  asc,
  between,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { DASHBOARD_MAX } from "@/lib/constants/limits";
import { removeControlCharacters, textToSave } from "@/lib/domain/controlCharacters";
import { localDayIn, sameTimeToday, startOfLocalDay } from "@/lib/domain/occurrencePlan";
import {
  BACKUP_DASHBOARD_KINDS,
  DashboardEntrySchema,
  DISMISSED_DAYS,
  ITEM_KINDS,
  LIST_MAX,
  NOTE_KINDS,
  NOTES_PER_DAY_MAX,
  type DailyEntryBody,
  type DailyKind,
  type DashboardEntry,
  type DashboardItem,
  type DashboardRange,
  type DashboardSource,
  type Decision,
  type ItemKind,
  type NoteEntryBody,
} from "@/lib/types/dashboard";
import { dashboardEntries, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { bytes } from "@/server/services/accountRoom";
import type { ServiceContext } from "@/server/services/context";
import { ConflictError, NotFoundError, ValidationError } from "@/server/services/errors";
import { parseRows, rowToDashboardEntry, type DashboardRow } from "@/server/services/mappers";
import { settingsServices } from "@/server/services/settings";
import { DASHBOARD_LOCK, isUuid, lockUserScope } from "@/server/services/shared";
import { taskServices } from "@/server/services/tasks";

const DAY_MS = 86_400_000;

/** What an accept acts on. */
const SEEN_FIELDS = ["title", "body", "action", "taskId"] as const;

/** The text of an entry that counts, in bytes; `octet_length` doesn't load it. */
const textBytes = sql<number>`coalesce(octet_length(${dashboardEntries.title}), 0) + octet_length(${dashboardEntries.body})`;

const full = (limit: string) =>
  new ConflictError(
    `The dashboard is full: at most ${limit} reviews, learning entries, important items and notes. Delete an important item or a note to make room.`,
  );

const REOPENED = { state: "open", decidedAt: null, previousDue: null } as const;

/**
 * Dashboard entries (#426). The routes validate the bodies and pass the `source` they read from
 * the session or key. Every write takes one lock per user, so a run and a click never mix;
 * a decision then locks its task, always in this order.
 */
export function dashboardServices(ctx: ServiceContext) {
  const { db, userId } = ctx;
  const live = and(eq(dashboardEntries.userId, userId), isNull(dashboardEntries.deletedAt));

  const write = <T>(fn: (tx: Database) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await lockUserScope(tx, DASHBOARD_LOCK, userId);
      return fn(tx);
    });

  /**
   * Refuses a write that would pass a limit of `DASHBOARD_MAX` (#674), with a 409 that names it. Only
   * what grows is checked, so a dashboard above a limit still takes everything that doesn't add to it.
   */
  async function checkLimits(
    tx: Database,
    growth: { entries: number; textBytes: number },
  ): Promise<void> {
    if (growth.entries <= 0 && growth.textBytes <= 0) return;
    const [used] = await tx
      .select({
        entries: count(),
        textBytes: sql`coalesce(sum(${textBytes}), 0)`.mapWith(Number),
      })
      .from(dashboardEntries)
      .where(and(live, inArray(dashboardEntries.kind, BACKUP_DASHBOARD_KINDS)));
    if (growth.entries > 0 && used.entries + growth.entries > DASHBOARD_MAX.entries) {
      throw full(DASHBOARD_MAX.entries.toLocaleString("en-US"));
    }
    if (growth.textBytes > 0 && used.textBytes + growth.textBytes > DASHBOARD_MAX.textBytes) {
      throw full(`${DASHBOARD_MAX.textBytes / 1024 / 1024} MB of text in`);
    }
  }

  async function requireTimeZone(tx: Database): Promise<string> {
    const { timeZone } = await settingsServices({ ...ctx, db: tx }).getSettings();
    if (!timeZone) {
      throw new ValidationError("dashboard", [
        { path: "timeZone", message: "Save the time zone in the settings first" },
      ]);
    }
    return timeZone;
  }

  /**
   * The entries of these days, plus every open suggestion and waiting item whatever its day: if
   * the Manager didn't run for a while, its last list stays visible.
   */
  async function getDashboardEntries({ from, to }: DashboardRange): Promise<DashboardEntry[]> {
    const rows = await db
      .select()
      .from(dashboardEntries)
      .where(
        and(live, or(between(dashboardEntries.date, from, to), eq(dashboardEntries.state, "open"))),
      )
      .orderBy(
        asc(dashboardEntries.date),
        asc(dashboardEntries.position),
        asc(dashboardEntries.createdAt),
        asc(dashboardEntries.id),
      );
    return parseRows(DashboardEntrySchema, "dashboard entry", rows.map(rowToDashboardEntry));
  }

  /**
   * The one review or learning entry of a day: created, or replaced by the newer text. Replacing
   * counts only with the text it adds (#674).
   */
  async function putDailyEntry(
    date: string,
    kind: DailyKind,
    { title, body }: DailyEntryBody,
    source: DashboardSource,
  ): Promise<DashboardEntry> {
    return write(async (tx) => {
      const [old] = await tx
        .select({ id: dashboardEntries.id, textBytes })
        .from(dashboardEntries)
        .where(and(live, eq(dashboardEntries.date, date), eq(dashboardEntries.kind, kind)));
      await checkLimits(tx, {
        entries: old ? 0 : 1,
        textBytes: bytes(title) + bytes(body) - (old?.textBytes ?? 0),
      });
      if (old) {
        const [updated] = await tx
          .update(dashboardEntries)
          .set({ title, body, source, updatedAt: new Date() })
          .where(and(live, eq(dashboardEntries.id, old.id)))
          .returning();
        return rowToDashboardEntry(updated);
      }
      const [row] = await tx
        .insert(dashboardEntries)
        .values({ id: crypto.randomUUID(), userId, date, kind, title, body, source })
        .returning();
      return rowToDashboardEntry(row);
    });
  }

  /**
   * An important item or a note. Limited per day too, so a faulty agent can't use up the whole
   * dashboard at once. Counted by creation: `date` comes from the agent and could be any day.
   */
  async function createDashboardEntry(
    entry: NoteEntryBody,
    source: DashboardSource,
    now: Date = new Date(),
  ): Promise<DashboardEntry> {
    return write(async (tx) => {
      const recent = await tx.$count(
        dashboardEntries,
        and(
          live,
          inArray(dashboardEntries.kind, NOTE_KINDS),
          gt(dashboardEntries.createdAt, new Date(now.getTime() - DAY_MS)),
        ),
      );
      if (recent >= NOTES_PER_DAY_MAX) {
        throw new ConflictError(
          `At most ${NOTES_PER_DAY_MAX} important items and notes in 24 hours.`,
        );
      }
      await checkLimits(tx, { entries: 1, textBytes: bytes(entry.title) + bytes(entry.body) });
      const [row] = await tx
        .insert(dashboardEntries)
        .values({ ...entry, id: crypto.randomUUID(), userId, source })
        .returning();
      return rowToDashboardEntry(row);
    });
  }

  /**
   * Removes a note or important item for good (#674): there is no undo for it. Any other kind is a
   * 404: deleting a suggestion would also delete the memory that it was dismissed.
   */
  async function deleteDashboardEntry(id: string): Promise<void> {
    if (!isUuid(id)) throw new NotFoundError("dashboard entry", id);
    const deleted = await write((tx) =>
      tx
        .delete(dashboardEntries)
        .where(and(live, eq(dashboardEntries.id, id), inArray(dashboardEntries.kind, NOTE_KINDS)))
        .returning({ id: dashboardEntries.id }),
    );
    if (deleted.length === 0) throw new NotFoundError("dashboard entry", id);
  }

  async function checkTasks(tx: Database, items: DashboardItem[]): Promise<void> {
    const taskIds = items.flatMap((item) => ("taskId" in item ? [item.taskId] : []));
    if (taskIds.length === 0) return;
    const rows = await tx
      .select({ id: tasks.id, seriesId: tasks.seriesId })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt), inArray(tasks.id, taskIds)));
    const known = new Map(rows.map((row) => [row.id, row]));
    const issues = items.flatMap((item, i) => {
      if (!("taskId" in item)) return [];
      const path = `items.${i}.taskId`;
      const task = known.get(item.taskId.toLowerCase());
      if (!task) return [{ path, message: "Unknown task" }];
      return item.action === "move_to_today" && task.seriesId !== null
        ? [{ path, message: "An occurrence of a series can't be moved" }]
        : [];
    });
    if (issues.length > 0) throw new ValidationError("dashboard", issues);
  }

  /**
   * Replaces the open list of one kind in one step and returns it. An item is recognised by its
   * key: an accepted one doesn't come back, a dismissed one only after 30 days, both while they
   * are among the newest decisions (`trimDecided`). It keeps its id only while it says and does the
   * same, so a click on an older view can't accept something the user hasn't seen (404).
   */
  async function replaceDashboardItems(
    kind: ItemKind,
    items: DashboardItem[],
    source: DashboardSource,
    now: Date = new Date(),
  ): Promise<DashboardEntry[]> {
    return write(async (tx) => {
      const date = localDayIn(await requireTimeZone(tx), now);
      await checkTasks(tx, items);
      const ofKind = and(live, eq(dashboardEntries.kind, kind));
      const existing = await tx.select().from(dashboardEntries).where(ofKind);
      const byKey = new Map(existing.map((row) => [row.itemKey, row]));
      const dismissedUntil = now.getTime() - DISMISSED_DAYS * DAY_MS;

      const sent = new Set(items.map((item) => item.key));
      const dropped = existing.filter((row) => row.state === "open" && !sent.has(row.itemKey!));
      if (dropped.length > 0) {
        await tx.delete(dashboardEntries).where(
          inArray(
            dashboardEntries.id,
            dropped.map((row) => row.id),
          ),
        );
      }

      for (const [position, item] of items.entries()) {
        const row = byKey.get(item.key);
        if (row?.state === "accepted") continue;
        if (row?.decidedAt && row.decidedAt.getTime() > dismissedUntil) continue;
        const values = {
          date,
          source,
          title: item.title,
          body: "body" in item ? item.body : "",
          position,
          reason: item.reason,
          action: item.action,
          taskId: "taskId" in item ? item.taskId.toLowerCase() : null,
          updatedAt: now,
          ...REOPENED,
        };
        if (row) {
          const same = SEEN_FIELDS.every((field) => row[field] === values[field]);
          const id = same ? row.id : crypto.randomUUID();
          await tx
            .update(dashboardEntries)
            .set({ ...values, id })
            .where(eq(dashboardEntries.id, row.id));
        } else {
          await tx
            .insert(dashboardEntries)
            .values({ ...values, id: crypto.randomUUID(), userId, kind, itemKey: item.key });
        }
      }

      const open = await tx
        .select()
        .from(dashboardEntries)
        .where(and(ofKind, eq(dashboardEntries.state, "open")))
        .orderBy(asc(dashboardEntries.position));
      return open.map(rowToDashboardEntry);
    });
  }

  /** The entry's task, locked until the decision is stored; 409 when it is gone. */
  async function lockEntryTask(tx: Database, entry: DashboardRow) {
    const [task] = entry.taskId
      ? await tx
          .select()
          .from(tasks)
          .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt), eq(tasks.id, entry.taskId)))
          .for("update")
      : [];
    if (!task) throw new ConflictError("The task no longer exists.");
    return task;
  }

  /** Does what the item proposes and returns what Undo needs to know. */
  async function applyAction(
    tx: Database,
    entry: DashboardRow,
    now: Date,
  ): Promise<Partial<Pick<DashboardRow, "taskId" | "previousDue">>> {
    const taskApi = taskServices({ ...ctx, db: tx });
    if (entry.action === "confirm_check") return {};
    if (entry.action === "create_task") {
      // A stored entry may hold control characters, tasks don't (#665). A title of nothing else is a 422.
      const notes = removeControlCharacters(entry.body);
      const task = await taskApi.createTask({
        title: textToSave(entry.title ?? ""),
        ...(notes && { notes }),
        priority: "none",
        dueDate: null,
        allDay: false,
        labelIds: [],
        subtasks: [],
        seriesId: null,
      });
      return { taskId: task.id };
    }
    const task = await lockEntryTask(tx, entry);
    if (task.status !== "open") throw new ConflictError("The task is no longer open.");
    if (entry.action === "confirm_done") {
      await taskApi.updateTask(task.id, { status: "done" });
      return {};
    }
    // Same rule as `canReschedule` in the app: the next edit of the series would delete it.
    if (task.seriesId !== null) {
      throw new ConflictError("An occurrence of a series can't be moved.");
    }
    const timeZone = await requireTimeZone(tx);
    const timed = task.dueDate !== null && !task.allDay ? task.dueDate : null;
    const today = timed ? sameTimeToday(timeZone, timed, now) : startOfLocalDay(timeZone, now);
    await taskApi.updateTask(task.id, { dueDate: today.toISOString(), allDay: timed === null });
    return {
      previousDue: { dueDate: task.dueDate?.toISOString() ?? null, allDay: task.allDay },
    };
  }

  /** Takes the action back; 409 when the task was changed since, so no later edit is lost. */
  async function revertAction(tx: Database, entry: DashboardRow): Promise<void> {
    if (entry.action === "confirm_check") return;
    const taskApi = taskServices({ ...ctx, db: tx });
    const task = await lockEntryTask(tx, entry);
    if (entry.decidedAt === null || task.updatedAt > entry.decidedAt) {
      throw new ConflictError("The task was changed since.");
    }
    if (entry.action === "create_task") await taskApi.deleteTask(task.id);
    else if (entry.action === "confirm_done") await taskApi.updateTask(task.id, { status: "open" });
    else if (entry.previousDue) await taskApi.updateTask(task.id, entry.previousDue);
  }

  /** Undo after a newer run must not push the list over its limit. */
  async function checkRoom(tx: Database, kind: ItemKind): Promise<void> {
    const open = await tx.$count(
      dashboardEntries,
      and(live, eq(dashboardEntries.kind, kind), eq(dashboardEntries.state, "open")),
    );
    if (open >= LIST_MAX[kind]) throw new ConflictError("The list is full by now.");
  }

  /**
   * Keeps the newest `DASHBOARD_MAX.decidedItems` decided items, both kinds together (#674). `newest`
   * was decided just now and always stays, also when the clock was set back in between.
   */
  async function trimDecided(tx: Database, newest: string): Promise<void> {
    const older = tx
      .select({ id: dashboardEntries.id })
      .from(dashboardEntries)
      .where(
        and(
          live,
          inArray(dashboardEntries.kind, ITEM_KINDS),
          isNotNull(dashboardEntries.decidedAt),
          ne(dashboardEntries.id, newest),
        ),
      )
      .orderBy(desc(dashboardEntries.decidedAt), desc(dashboardEntries.id))
      .offset(DASHBOARD_MAX.decidedItems - 1);
    await tx.delete(dashboardEntries).where(inArray(dashboardEntries.id, older));
  }

  /**
   * The user's decision about a suggestion or waiting item; the task change and the entry are
   * stored together or not at all. Repeating the same decision returns the entry unchanged, so
   * a double click does it once. An accept or dismiss also removes the oldest decided items
   * (`trimDecided`).
   */
  async function decideDashboardEntry(
    id: string,
    decision: Decision,
    now: Date = new Date(),
  ): Promise<DashboardEntry> {
    if (!isUuid(id)) throw new NotFoundError("dashboard entry", id);
    return write(async (tx) => {
      const own = and(live, eq(dashboardEntries.id, id));
      const [entry] = await tx.select().from(dashboardEntries).where(own);
      if (!entry) throw new NotFoundError("dashboard entry", id);
      const kind = ITEM_KINDS.find((itemKind) => itemKind === entry.kind);
      if (!kind) {
        throw new ValidationError("decision", [
          { path: "decision", message: "Only suggestions and waiting items can be decided" },
        ]);
      }

      const target = ({ accept: "accepted", dismiss: "dismissed", undo: "open" } as const)[
        decision
      ];
      if (entry.state === target) return rowToDashboardEntry(entry);

      let changes: Partial<DashboardRow>;
      if (target === "open") {
        await checkRoom(tx, kind);
        if (entry.state === "accepted") await revertAction(tx, entry);
        changes = { ...REOPENED, ...(entry.action === "create_task" && { taskId: null }) };
      } else {
        if (entry.state !== "open") throw new ConflictError("This was already decided.");
        const applied = target === "accepted" ? await applyAction(tx, entry, now) : {};
        // After the task's own change: Undo compares the two times.
        changes = { state: target, decidedAt: new Date(), ...applied };
      }
      const [row] = await tx
        .update(dashboardEntries)
        .set({ ...changes, updatedAt: new Date() })
        .where(own)
        .returning();
      if (!row) throw new NotFoundError("dashboard entry", id);
      if (target !== "open") await trimDecided(tx, row.id);
      return rowToDashboardEntry(row);
    });
  }

  return {
    getDashboardEntries,
    putDailyEntry,
    createDashboardEntry,
    deleteDashboardEntry,
    replaceDashboardItems,
    decideDashboardEntry,
  };
}
