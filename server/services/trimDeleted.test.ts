import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import {
  appSettings,
  labels,
  seriesLabels,
  subtasks,
  taskLabels,
  tasks,
  taskSeries,
} from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services, type Services } from "@/server/services";
import { pagedChanges } from "@/server/services/changes";
import { CursorTooOldError, NotFoundError } from "@/server/services/errors";
import { trimDeleted } from "@/server/services/trimDeleted";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSeries, newTask } from "@/server/test/fixtures";

let db: Database;
let close: () => Promise<void>;
let userId: string;
let me: Services;

const MINUTE = 60_000;
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());
beforeEach(async () => {
  userId = await createTestUser(db);
  me = services({ db, userId, source: "ui" });
  await me.updateSettings({ timeZone: "Europe/Berlin" });
});

/** `n` tasks, "old 1" deleted a day and a minute ago, "old 2" two minutes ago on that day, … */
const fillDeletedTasks = (n: number, { title = "old", notes = "", owner = userId } = {}) =>
  db.execute(sql`
    insert into tasks (id, user_id, title, notes, deleted_at, updated_at)
    select gen_random_uuid(), ${owner}, ${title}::text || ' ' || i, nullif(${notes}::text, ''), at, at
    from generate_series(1, ${n}::int) i,
      lateral (select now() - interval '1 day' - i * interval '1 minute' as at) as deletion`);
const fillSubtasks = (taskId: string, n: number, title = "x") =>
  db.execute(sql`
    insert into subtasks (id, task_id, user_id, title, sort_order)
    select gen_random_uuid(), ${taskId}, ${userId}, ${title}, lpad(i::text, 6, '0')
    from generate_series(1, ${n}::int) i`);
const fillDeletedSeries = (n: number, notes = "") =>
  db.execute(sql`
    insert into task_series (id, user_id, title, notes, recurrence, start_date, deleted_at, updated_at)
    select gen_random_uuid(), ${userId}, 'old ' || i, nullif(${notes}::text, ''),
      '{"frequency":"daily","interval":1}', now(), at, at
    from generate_series(1, ${n}::int) i,
      lateral (select now() - interval '1 day' - i * interval '1 minute' as at) as deletion`);
const fillLabels = (n: number, { deleted = false } = {}) =>
  db.execute(sql`
    insert into labels (id, user_id, name, color, deleted_at, updated_at)
    select gen_random_uuid(), ${userId}, 'old ' || i, ${LABEL_COLOR_HEXES[0]},
      case when ${deleted}::boolean then at end, at
    from generate_series(1, ${n}::int) i,
      lateral (select now() - interval '1 day' - i * interval '1 minute' as at) as deletion`);

/** A task that was deleted `minutes` ago. */
async function deletedTask(minutes: number, overrides: Parameters<typeof newTask>[0] = {}) {
  const task = await me.createTask(newTask(overrides));
  await deletedAgo(tasks, task.id, minutes * MINUTE);
  return task.id;
}
async function deletedAgo(table: typeof tasks | typeof taskSeries, id: string, ms: number) {
  const at = new Date(Date.now() - ms);
  await db.update(table).set({ deletedAt: at, updatedAt: at }).where(eq(table.id, id));
}

type Table = typeof tasks | typeof taskSeries | typeof labels;
const exists = async (table: Table, id: string) => (await db.$count(table, eq(table.id, id))) === 1;
const allOf = (table: Table, owner = userId) => db.$count(table, eq(table.userId, owner));
const titles = async (table: typeof tasks | typeof taskSeries = tasks) =>
  (await db.select({ title: table.title }).from(table).where(eq(table.userId, userId))).map(
    (row) => row.title,
  );
const subs = (n: number, title = "x") =>
  Array.from({ length: n }, () => ({ id: crypto.randomUUID(), title, done: false }));
const markerOf = async () =>
  (
    await db
      .select({ at: appSettings.dataResetAt })
      .from(appSettings)
      .where(eq(appSettings.userId, userId))
  )[0].at;

describe("deleted rows per account (#664)", () => {
  it("keeps the newest 1,000 deleted tasks when a task is created", async () => {
    await fillDeletedTasks(1_003);
    const { id } = await me.createTask(newTask({ title: "New" }));
    const left = await titles();
    expect(left).toHaveLength(1_001);
    expect(left).toEqual(expect.arrayContaining(["New", "old 1", "old 1000"]));
    expect(left.filter((title) => /^old 100[123]$/.test(title))).toEqual([]);
    expect(await exists(tasks, id)).toBe(true);
  });

  it("removes nothing while every limit is kept", async () => {
    await fillDeletedTasks(1_000);
    await fillDeletedSeries(100);
    await fillLabels(200, { deleted: true });
    await me.createTask(newTask());
    expect([await allOf(tasks), await allOf(taskSeries), await allOf(labels)]).toEqual([
      1_001, 100, 200,
    ]);
    expect(await markerOf()).toBeNull();
  });

  it("removes the lower ids first among rows deleted at the same moment", async () => {
    await db.execute(sql`
      insert into tasks (id, user_id, title, deleted_at)
      select gen_random_uuid(), ${userId}, 'same', now() from generate_series(1, 1005)`);
    const before = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.userId, userId))
      .orderBy(tasks.id);
    await me.createTask(newTask());
    const left = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), eq(tasks.title, "same")))
      .orderBy(tasks.id);
    expect(left).toEqual(before.slice(5));
  });

  it("removes old tasks for the subtasks limit, but none without subtasks", async () => {
    const newest = await deletedTask(1);
    await fillSubtasks(newest, 3_000);
    const middle = await deletedTask(2);
    await fillSubtasks(middle, 2_000);
    const old = await deletedTask(3, { subtasks: subs(1) });
    const plain = await deletedTask(4);
    await me.createTask(newTask());
    expect(await exists(tasks, newest)).toBe(true);
    expect(await exists(tasks, middle)).toBe(true);
    expect(await exists(tasks, old)).toBe(false);
    expect(await exists(tasks, plain)).toBe(true);
    expect(await db.$count(subtasks, eq(subtasks.userId, userId))).toBe(5_000);
  });

  it("counts the labels of deleted tasks and series together", async () => {
    await fillLabels(200);
    await fillDeletedTasks(25);
    await db.execute(sql`
      insert into task_labels (task_id, label_id)
      select t.id, l.id from tasks t cross join labels l
      where t.user_id = ${userId} and l.user_id = ${userId}`); // 5,000
    const [label] = await me.getLabels();
    const series = await me.createTaskSeries(newSeries({ active: false, labelIds: [label.id] }));
    await me.deleteTaskSeriesAndOccurrences(series.id); // the newest deletion
    await me.createTask(newTask({ title: "New", labelIds: [label.id] }));
    expect(await exists(taskSeries, series.id)).toBe(true);
    expect(await titles()).not.toContain("old 25");
    expect(await allOf(tasks)).toBe(25); // 24 old ones and the new one
    expect(await db.$count(seriesLabels, eq(seriesLabels.seriesId, series.id))).toBe(1);
  });

  it("counts the text of tasks, subtasks, notes and series in bytes", async () => {
    const MB = 1024 * 1024;
    // 1 MB and a bit in the notes, half a MB in subtasks, the rest in a series.
    const newest = await deletedTask(1, { title: "ä" }); // 2 bytes
    await db
      .update(tasks)
      .set({ notes: "x".repeat(MB - 2) })
      .where(eq(tasks.id, newest));
    await deletedAgo(tasks, newest, MINUTE);
    const second = await deletedTask(2, { title: "x" });
    await fillSubtasks(second, 2, "ü".repeat(MB / 4)); // 1 MB, 1 byte too much with the title
    await fillDeletedSeries(1, "x".repeat(10));
    await me.createTask(newTask());
    expect(await exists(tasks, newest)).toBe(true);
    expect(await exists(tasks, second)).toBe(false);
    expect(await titles(taskSeries)).toEqual([]);
  });

  it("keeps the newest 100 deleted series and 200 deleted labels", async () => {
    await fillDeletedSeries(102);
    await fillLabels(203, { deleted: true });
    await me.createTask(newTask());
    const left = await titles(taskSeries);
    expect(left).toHaveLength(100);
    expect(left).toEqual(expect.arrayContaining(["old 1", "old 100"]));
    const names = (
      await db.select({ name: labels.name }).from(labels).where(eq(labels.userId, userId))
    ).map((row) => row.name);
    expect(names).toHaveLength(200);
    expect(names).toEqual(expect.arrayContaining(["old 1", "old 200"]));
  });

  it("removes a deleted series together with its deleted tasks", async () => {
    const series = await me.createTaskSeries(newSeries({ startDate: ago(DAY) }));
    await me.deleteTaskSeriesAndOccurrences(series.id);
    await deletedAgo(taskSeries, series.id, 2 * DAY);
    await fillDeletedSeries(100);
    await me.createTask(newTask({ title: "New" }));
    expect(await exists(taskSeries, series.id)).toBe(false);
    expect(await titles()).toEqual(["New"]);
  });

  it("keeps a deleted series as long as a task that isn't deleted belongs to it", async () => {
    const series = await me.createTaskSeries(newSeries({ startDate: ago(DAY) }));
    const count = await allOf(tasks);
    await deletedAgo(taskSeries, series.id, 2 * DAY);
    await fillDeletedSeries(100);
    await me.createTask(newTask());
    expect(await exists(taskSeries, series.id)).toBe(true);
    expect(await allOf(tasks)).toBe(count + 1);
    expect(await db.$count(tasks, eq(tasks.seriesId, series.id))).toBe(count);
  });

  it("changes no other account and nothing that isn't deleted", async () => {
    const other = await createTestUser(db);
    await fillDeletedTasks(1_010, { owner: other });
    await fillDeletedTasks(1_010);
    const label = await me.createLabel({ name: "Live", color: LABEL_COLOR_HEXES[0] });
    const live = await me.createTask(newTask({ labelIds: [label.id], subtasks: subs(2) }));
    await me.createTask(newTask());
    expect(await allOf(tasks, other)).toBe(1_010);
    expect(await allOf(tasks)).toBe(1_002);
    expect(await me.getTask(live.id)).toEqual(live);
  });
});

describe("when deleted rows are removed (#664)", () => {
  const color = LABEL_COLOR_HEXES[0];
  const aTask = () => me.createTask(newTask());
  const aSeries = () => me.createTaskSeries(newSeries({ startDate: ago(DAY) }));

  it.each<[string, () => Promise<() => Promise<unknown>>]>([
    ["a new task", async () => () => me.createTask(newTask())],
    [
      "a longer task",
      async () => {
        const { id } = await aTask();
        return () => me.updateTask(id, { title: "A longer title" });
      },
    ],
    ["a new label", async () => () => me.createLabel({ name: "New", color })],
    ["a label of a quick add", async () => () => me.ensureLabels(["New"])],
    ["a new series", async () => aSeries],
    [
      "a resumed series",
      async () => {
        const { id } = await me.createTaskSeries(newSeries({ active: false }));
        return () => me.updateTaskSeries(id, { active: true });
      },
    ],
    [
      "a series that gets more subtasks of the same length",
      async () => {
        const { id } = await me.createTaskSeries(
          newSeries({ startDate: ago(DAY), subtaskTemplate: [{ title: "ab" }] }),
        );
        const subtaskTemplate = [{ title: "a" }, { title: "b" }];
        return () => me.updateTaskSeriesAndRegenerate(id, { subtaskTemplate });
      },
    ],
    [
      "an edited series",
      async () => {
        const { id } = await aSeries();
        return () => me.updateTaskSeriesAndRegenerate(id, { title: "A longer title" });
      },
    ],
    [
      "an edit that only brings a deleted occurrence of the series back",
      async () => {
        const { id } = await aSeries();
        const [first] = await db.select().from(tasks).where(eq(tasks.seriesId, id)).limit(1);
        await me.deleteTask(first.id);
        return async () => {
          await me.updateTaskSeriesAndRegenerate(id, { priority: "high" });
          expect(await me.getTask(first.id)).toBeDefined();
        };
      },
    ],
    [
      "the occurrences of a new day",
      async () => {
        const { id } = await me.createTaskSeries(newSeries({ active: false }));
        await db.update(taskSeries).set({ active: true }).where(eq(taskSeries.id, id));
        return () => me.getTasks();
      },
    ],
  ])("removes them with %s", async (_, prepare) => {
    const write = await prepare();
    await fillDeletedTasks(1_001);
    await write();
    expect(await titles()).toContain("old 1000");
    expect(await titles()).not.toContain("old 1001");
  });

  it("removes none when a task is deleted, restored, completed or shortened", async () => {
    const task = await me.createTask(newTask({ title: "Long title" }));
    const gone = await me.createTask(newTask({ title: "Gone" }));
    await me.ensureLabels(["home"]);
    await fillDeletedTasks(1_050);
    await me.deleteTask(gone.id);
    await me.restoreTask(gone.id);
    await me.updateTask(task.id, { status: "done" });
    await me.updateTask(task.id, { title: "Short" });
    await me.ensureLabels(["home"]);
    await me.deleteTask(task.id);
    expect(await allOf(tasks)).toBe(1_052);
  });

  it("removes none when a series is paused or shortened, or a new day has nothing new", async () => {
    const { id } = await me.createTaskSeries(
      newSeries({ title: "Long title", startDate: ago(DAY) }),
    );
    await fillDeletedTasks(1_001);
    const deletedOld = async () =>
      (await titles()).filter((title) => title.startsWith("old ")).length;
    await me.updateTaskSeries(id, { active: false });
    await me.updateTaskSeriesAndRegenerate(id, { title: "Short" });
    await me.updateTaskSeries(id, { active: true });
    await db.update(appSettings).set({ occurrencesGeneratedOn: null });
    await me.getTasks();
    expect(await deletedOld()).toBe(1_001);
  });

  it("brings a task back as before after other writes removed older ones", async () => {
    await me.ensureLabels(["home", "work"]);
    const labelIds = (await me.getLabels()).map((label) => label.id);
    const task = await me.createTask(
      newTask({ title: "Undo me", notes: "Notes", labelIds, subtasks: subs(3) }),
    );
    await fillDeletedTasks(1_500);
    await me.deleteTask(task.id);
    await me.createTask(newTask());
    expect(await allOf(tasks)).toBe(1_001);
    const restored = await me.restoreTask(task.id);
    expect(restored).toEqual({ ...task, updatedAt: restored.updatedAt });
    await expect(me.restoreTask(crypto.randomUUID())).rejects.toThrow(NotFoundError);
  });

  it("gives up when a row stays locked, and the new task is saved", async () => {
    await fillDeletedTasks(1_001);
    // Stands for a cascade that meets a lock: PGlite has one connection.
    await db.execute(sql`
      create function locked_row() returns trigger language plpgsql as $$
      begin
        if current_setting('lock_timeout') <> '200ms' then
          raise exception 'the lock timeout is %', current_setting('lock_timeout');
        end if;
        raise exception 'canceling statement due to lock timeout'
          using errcode = 'lock_not_available';
      end $$`);
    await db.execute(sql`
      create trigger locked_row before delete on tasks for each row execute function locked_row()`);
    try {
      const task = await me.createTask(newTask({ title: "Saved" }));
      expect(await me.getTask(task.id)).toMatchObject({ title: "Saved" });
      expect(await allOf(tasks)).toBe(1_002);
      expect(await markerOf()).toBeNull();
    } finally {
      await db.execute(sql`drop trigger locked_row on tasks`);
      await db.execute(sql`drop function locked_row()`);
    }
    await me.createTask(newTask());
    expect(await allOf(tasks)).toBe(1_002);
  });

  it("leaves the lock timeout of the transaction as it was", async () => {
    const timeoutOf = async (on: Database) => {
      const { rows } = (await on.execute(sql`show lock_timeout`)) as unknown as {
        rows: { lock_timeout: string }[];
      };
      return rows[0].lock_timeout;
    };
    const before = await timeoutOf(db);
    await fillDeletedTasks(1_001);
    await db.transaction(async (tx) => {
      await trimDeleted(tx, userId);
      expect(await timeoutOf(tx)).toBe(before);
    });
    expect(before).not.toBe("200ms");
    expect(await allOf(tasks)).toBe(1_000);
  });
});

describe("deleted occurrences of an existing series (#664)", () => {
  const template = { subtaskTemplate: [{ title: "a" }, { title: "b" }], notes: "Notes" };
  const occurrencesOf = (seriesId: string) =>
    db.select().from(tasks).where(eq(tasks.seriesId, seriesId)).orderBy(tasks.occurrenceDate);

  /** A daily series whose occurrence of tomorrow was deleted two days ago. */
  async function seriesWithDeleted() {
    await me.ensureLabels(["home"]);
    const labelIds = (await me.getLabels()).map((label) => label.id);
    const series = await me.createTaskSeries(
      newSeries({ ...template, labelIds, startDate: ago(DAY) }),
    );
    const tomorrow = (await occurrencesOf(series.id))[1];
    await deletedAgo(tasks, tomorrow.id, 2 * DAY);
    return { series, labelIds, occurrence: (await occurrencesOf(series.id))[1] };
  }
  /** Uses up the limit of subtasks with a newer deletion. */
  const fillRoom = async () => fillSubtasks(await deletedTask(1), 5_000);
  const contentOf = async (taskId: string) => [
    await db.$count(subtasks, eq(subtasks.taskId, taskId)),
    await db.$count(taskLabels, eq(taskLabels.taskId, taskId)),
  ];

  const LONG = `${"😀".repeat(60)} end`; // 124 characters in JavaScript, 64 in Postgres
  const SHORT = "😀".repeat(50);

  it("lose the end of a long title until an edit of the series", async () => {
    const series = await me.createTaskSeries(newSeries({ title: LONG, startDate: ago(DAY) }));
    const [, tomorrow] = await occurrencesOf(series.id);
    await deletedAgo(tasks, tomorrow.id, 2 * DAY);
    const [, before] = await occurrencesOf(series.id);
    // Newer deletions that use up the limit for text.
    await db.execute(sql`
      update tasks set deleted_at = now(), notes = repeat('n', 40000)
      where series_id = ${series.id} and occurrence_date > ${tomorrow.occurrenceDate}`);
    await me.createTask(newTask());
    const [, after] = await occurrencesOf(series.id);
    expect(after).toEqual({ ...before, title: SHORT });

    await me.updateTaskSeriesAndRegenerate(series.id, { priority: "high" });
    expect(await me.getTask(tomorrow.id)).toMatchObject({ title: LONG, priority: "high" });
  });

  it("come back with the short title once their series is deleted", async () => {
    const { series, occurrence } = await seriesWithDeleted();
    await db.update(tasks).set({ title: LONG }).where(eq(tasks.id, occurrence.id));
    await fillRoom();
    await me.createTask(newTask());
    await me.deleteTaskSeriesKeepingTasks(series.id);
    expect(await me.restoreTask(occurrence.id)).toMatchObject({
      title: SHORT,
      subtasks: [],
      labelIds: [],
      seriesId: null,
    });
  });

  it("keep the limit for text with long titles alone", async () => {
    await db.execute(sql`
      with many as (
        insert into task_series (id, user_id, title, recurrence, start_date, active)
        select gen_random_uuid(), ${userId}, 'many', '{"frequency":"daily","interval":1}', now(), false
        from generate_series(1, 100) returning id
      )
      insert into tasks (id, user_id, title, series_id, occurrence_date, deleted_at)
      select gen_random_uuid(), ${userId}, repeat('t', 500), many.id, current_date + day, now()
      from many, generate_series(1, 50) day`);
    await me.createTask(newTask({ title: "New" }));
    const long = (await titles()).filter((title) => title.length === 500);
    expect(long).toHaveLength(Math.floor((2 * 1024 * 1024) / 450));
    expect((await titles()).filter((title) => title.length === 50)).toHaveLength(
      5_000 - long.length,
    );
  });

  it.each([
    [50, 50],
    [51, 50],
  ])("keep at most 50 characters of a title of %i", async (length, kept) => {
    const title = "t".repeat(length);
    const series = await me.createTaskSeries(newSeries({ title, startDate: ago(DAY) }));
    const [, tomorrow] = await occurrencesOf(series.id);
    await deletedAgo(tasks, tomorrow.id, 2 * DAY);
    // A newer deletion that takes all the room for text: "old 1" is 5 of the bytes.
    await fillDeletedTasks(1, { notes: "n".repeat(2 * 1024 * 1024 - 5) });
    await me.createTask(newTask());
    const [, after] = await occurrencesOf(series.id);
    expect(after.title).toBe("t".repeat(kept));
  });

  it("lose subtasks, labels and notes, keep their day and come back from the template", async () => {
    const { series, labelIds, occurrence } = await seriesWithDeleted();
    await fillRoom();
    await me.createTask(newTask());
    expect(await contentOf(occurrence.id)).toEqual([0, 0]);
    // The feed doesn't report it again, and no cursor gets too old.
    expect((await occurrencesOf(series.id))[1]).toEqual({ ...occurrence, notes: null });
    expect(await markerOf()).toBeNull();

    await me.generateOccurrences();
    const sameDay = (await occurrencesOf(series.id)).filter(
      (row) => row.occurrenceDate === occurrence.occurrenceDate,
    );
    expect(sameDay).toHaveLength(1);
    expect(sameDay[0].deletedAt).not.toBeNull();

    await me.updateTaskSeriesAndRegenerate(series.id, { title: "Edited" });
    const back = await me.getTask(occurrence.id);
    expect(back).toMatchObject({ title: "Edited", notes: "Notes", labelIds });
    expect(back?.subtasks.map((subtask) => subtask.title)).toEqual(["a", "b"]);
  });

  it("keep everything while the limits are kept", async () => {
    const { occurrence } = await seriesWithDeleted();
    await me.createTask(newTask());
    expect(await contentOf(occurrence.id)).toEqual([2, 1]);
  });

  it("don't use up the room of other deleted tasks", async () => {
    await db.execute(sql`
      with many as (
        insert into task_series (id, user_id, title, recurrence, start_date, active)
        select gen_random_uuid(), ${userId}, 'many', '{"frequency":"daily","interval":1}', now(), false
        from generate_series(1, 30) returning id
      )
      insert into tasks (id, user_id, title, notes, series_id, occurrence_date, deleted_at)
      select gen_random_uuid(), ${userId}, repeat('t', 500), repeat('n', 1500), many.id,
        current_date + day, now() from many, generate_series(1, 50) day`);
    await fillDeletedTasks(1_000);
    await me.createTask(newTask({ title: "New" }));
    const left = await titles();
    expect(left.filter((title) => title.startsWith("old"))).toHaveLength(1_000);
    expect(left.filter((title) => title.startsWith("t"))).toHaveLength(1_500);
    // Their texts are newer than every other deletion, but go first: 2.8 MB before.
    const [{ text }] = await db
      .select({
        text: sql<number>`sum(octet_length(title) - 50 + octet_length(notes))`.mapWith(Number),
      })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), isNotNull(tasks.notes)));
    expect(text).toBeGreaterThan(2_000_000);
    expect(text).toBeLessThan(2 * 1024 * 1024);
  });

  it("aren't changed again by the next write", async () => {
    const { occurrence } = await seriesWithDeleted();
    await db.update(tasks).set({ title: LONG }).where(eq(tasks.id, occurrence.id));
    await fillRoom();
    await me.createTask(newTask());
    const version = () =>
      db
        .select({ xmin: sql<string>`xmin::text` })
        .from(tasks)
        .where(eq(tasks.id, occurrence.id));
    const before = await version();
    await me.createTask(newTask());
    expect(await version()).toEqual(before);
  });

  it("are removed once their day is over or their series is deleted", async () => {
    const { series, occurrence } = await seriesWithDeleted();
    const deleted = await seriesWithDeleted();
    await me.deleteTaskSeriesAndOccurrences(deleted.series.id);
    await deletedAgo(tasks, deleted.occurrence.id, 2 * DAY);
    await fillSubtasks(await deletedTask(0), 5_000);
    // The day ends last in UTC-12: at noon UTC of the following day.
    const over = Date.parse(`${occurrence.occurrenceDate}T12:00:00Z`) + DAY;
    await me.generateOccurrences(new Date(over - 1));
    expect(await exists(tasks, occurrence.id)).toBe(true);
    expect(await exists(tasks, deleted.occurrence.id)).toBe(false);

    await fillSubtasks(occurrence.id, 1);
    // A day later: the write has a new occurrence to create, so it removes rows again.
    await me.generateOccurrences(new Date(over + DAY));
    expect(await exists(tasks, occurrence.id)).toBe(false);
    expect(await exists(taskSeries, series.id)).toBe(true);
  });
});

describe("changes feed after an early removal (#664)", () => {
  const feeds = () => [me.listTaskChanges, me.listTaskSeriesChanges, me.listLabelChanges];

  it("refuses a cursor older than a removed deletion, and answers a newer one", async () => {
    const at = Date.now() - DAY;
    await fillDeletedTasks(1_000);
    const removed = await me.createTask(newTask());
    const deletedAt = new Date(at - 1_000 * MINUTE);
    await db
      .update(tasks)
      .set({ deletedAt: new Date(at - 2 * DAY), updatedAt: deletedAt })
      .where(eq(tasks.id, removed.id)); // changed again after its deletion
    await me.createTask(newTask());
    expect(await exists(tasks, removed.id)).toBe(false);
    expect(await markerOf()).toEqual(deletedAt);

    for (const feed of feeds()) {
      await expect(feed(new Date(deletedAt.getTime() - 1).toISOString())).rejects.toThrow(
        CursorTooOldError,
      );
      await expect(feed(deletedAt.toISOString())).resolves.toBeDefined();
    }
    expect((await me.listTaskChanges(ago(DAY + 2.5 * MINUTE))).deleted).toHaveLength(2);
    expect(await me.getTasks()).toHaveLength(1);
    await expect(me.listExerciseChanges(ago(25 * DAY))).resolves.toBeDefined();
  });

  it("also counts removed series and labels", async () => {
    await fillDeletedSeries(101);
    await me.createTask(newTask());
    const first = await markerOf();
    expect(first).not.toBeNull();
    await fillLabels(200, { deleted: true });
    await db.execute(sql`
      insert into labels (id, user_id, name, color, deleted_at, updated_at)
      values (gen_random_uuid(), ${userId}, 'oldest', ${LABEL_COLOR_HEXES[0]},
        now() - interval '20 days', now() - interval '1 hour')`);
    await me.createTask(newTask());
    expect((await markerOf())!.getTime()).toBeGreaterThan(first!.getTime());
  });

  it("rounds up, so a cursor in the same millisecond is refused", async () => {
    await fillDeletedTasks(1_000);
    await db.execute(sql`
      insert into tasks (id, user_id, title, deleted_at, updated_at)
      select gen_random_uuid(), ${userId}, 'micro', at - interval '3 days', at
      from (select date_trunc('milliseconds', now() - interval '1 hour')
        + interval '456 microseconds' as at) as deletion`);
    const [{ ms }] = await db
      .select({ ms: sql<number>`floor(extract(epoch from updated_at) * 1000)`.mapWith(Number) })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), eq(tasks.title, "micro")));
    await me.createTask(newTask());
    await expect(me.listTaskChanges(new Date(ms).toISOString())).rejects.toThrow(CursorTooOldError);
    await expect(me.listTaskChanges(new Date(ms + 1).toISOString())).resolves.toBeDefined();
  });

  it("never moves the marker back", async () => {
    const later = new Date();
    await db.update(appSettings).set({ dataResetAt: later }).where(eq(appSettings.userId, userId));
    await fillDeletedTasks(1_001);
    await me.createTask(newTask());
    expect(await allOf(tasks)).toBe(1_001);
    expect(await markerOf()).toEqual(later);
  });

  it("removes rows without saved settings too, where every cursor is refused", async () => {
    await db.delete(appSettings).where(eq(appSettings.userId, userId));
    await fillDeletedTasks(1_001);
    await me.createTask(newTask());
    expect(await allOf(tasks)).toBe(1_001);
    await expect(me.listTaskChanges(ago(MINUTE))).rejects.toThrow(CursorTooOldError);
  });

  it("answers 410 when rows are removed while it reads", async () => {
    const live = await me.createTask(newTask());
    await db
      .update(tasks)
      .set({ updatedAt: new Date(Date.now() - 9 * DAY) })
      .where(eq(tasks.id, live.id));
    await fillDeletedTasks(1_001);
    const read = (remove: () => Promise<unknown>) =>
      pagedChanges({
        db,
        table: tasks,
        userId,
        updatedSince: ago(10 * DAY),
        now: new Date(),
        page: {},
        load: async () => {
          await remove();
          return [];
        },
      });
    await expect(read(async () => {})).resolves.toBeDefined();
    await expect(read(() => me.createTask(newTask()))).rejects.toThrow(CursorTooOldError);
  });

  it("refuses the next page when a row of it was removed", async () => {
    const since = ago(10 * DAY);
    await me.getTasks(); // the first read of a day removes rows too
    await fillDeletedTasks(1_001);
    const first = await me.listTaskChanges(since, new Date(), { limit: "1" });
    expect(first.hasMore).toBe(true);
    await me.createTask(newTask());
    await expect(
      me.listTaskChanges(since, new Date(), { limit: "1", after: first.next ?? undefined }),
    ).rejects.toThrow(CursorTooOldError);
    expect(await db.$count(tasks, and(eq(tasks.userId, userId), isNull(tasks.deletedAt)))).toBe(1);
  });
});
