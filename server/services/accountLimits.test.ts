import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_MAX } from "@/lib/constants/limits";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import { makeTask } from "@/lib/test/factories";
import { appSettings, labels, subtasks, tasks, taskSeries } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services, type Services } from "@/server/services";
import { ConflictError, ValidationError } from "@/server/services/errors";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSeries, newTask } from "@/server/test/fixtures";

let db: Database;
let close: () => Promise<void>;
let userId: string;
let me: Services;
const now = new Date("2026-10-16T22:30:00Z"); // 17 Oct in Berlin
const tomorrow = new Date("2026-10-17T22:30:00Z");

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());
beforeEach(async () => {
  userId = await createTestUser(db);
  me = services({ db, userId, source: "ui" });
  await me.updateSettings({ timeZone: "Europe/Berlin" });
});

/** Adds rows directly, like data from before the limits. */
const fillTasks = (n: number, { notes = "", owner = userId, deleted = false } = {}) =>
  db.execute(sql`
    insert into tasks (id, user_id, title, notes, deleted_at)
    select gen_random_uuid(), ${owner}, 'x', nullif(${notes}::text, ''),
      case when ${deleted}::boolean then now() end
    from generate_series(1, ${n}::int)`);
const fillSubtasks = (taskId: string, n: number) =>
  db.execute(sql`
    insert into subtasks (id, task_id, user_id, title, sort_order)
    select gen_random_uuid(), ${taskId}, ${userId}, 'x', lpad(i::text, 6, '0')
    from generate_series(1, ${n}::int) i`);
const fillSeries = (n: number) =>
  db.execute(sql`
    insert into task_series (id, user_id, title, recurrence, start_date, active)
    select gen_random_uuid(), ${userId}, 'x', '{"frequency":"daily","interval":1}', now(), false
    from generate_series(1, ${n}::int)`);
const fillLabels = (n: number) =>
  db.execute(sql`
    insert into labels (id, user_id, name, color)
    select gen_random_uuid(), ${userId}, 'label' || i, ${LABEL_COLOR_HEXES[0]}
    from generate_series(1, ${n}::int) i`);

const countOf = (table: typeof tasks | typeof taskSeries | typeof labels) =>
  db.$count(table, and(eq(table.userId, userId), isNull(table.deletedAt)));
const subtaskCount = () => db.$count(subtasks, eq(subtasks.userId, userId));
const subs = (n: number, title = "x") =>
  Array.from({ length: n }, () => ({ id: crypto.randomUUID(), title, done: false }));

async function expectFull(write: Promise<unknown>, limit: string) {
  const error = await write.then(
    () => null,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(ConflictError);
  expect((error as Error).message).toContain(limit);
}

describe("tasks per account (#657)", () => {
  it("gives away the last free place and refuses the next task", async () => {
    await fillTasks(ACCOUNT_MAX.tasks - 1);
    const last = await me.createTask(newTask({ title: "Last" }));
    await expectFull(me.createTask(newTask()), "5,000 tasks");
    expect(await countOf(tasks)).toBe(ACCOUNT_MAX.tasks);
    await me.deleteTask(last.id);
    await me.createTask(newTask());
    await expectFull(me.restoreTask(last.id), "5,000 tasks");
    expect(await me.getTask(last.id)).toBeUndefined();
  });

  it("counts neither deleted tasks nor those of other users", async () => {
    await fillTasks(ACCOUNT_MAX.tasks, { deleted: true });
    await fillTasks(ACCOUNT_MAX.tasks, { owner: await createTestUser(db) });
    await expect(me.createTask(newTask())).resolves.toBeTruthy();
  });

  it("stays usable above a limit: complete, shorten, delete", async () => {
    const task = await me.createTask(
      newTask({ title: "Long title", notes: "Notes", subtasks: subs(2) }),
    );
    const other = await me.createTask(newTask());
    await fillTasks(ACCOUNT_MAX.tasks + 5);
    await fillSubtasks(other.id, ACCOUNT_MAX.subtasks);
    expect((await me.updateTask(task.id, { status: "done" })).status).toBe("done");
    expect((await me.updateTask(task.id, { title: "Short", notes: "" })).title).toBe("Short");
    expect((await me.updateTask(task.id, { subtasks: subs(1) })).subtasks).toHaveLength(1);
    await me.deleteTask(task.id);
    expect(await me.getTask(task.id)).toBeUndefined();
  });
});

describe("subtasks and text per account (#657)", () => {
  it("refuses a task, a change and a restore above the subtask limit", async () => {
    const full = await me.createTask(newTask());
    await fillSubtasks(full.id, ACCOUNT_MAX.subtasks - 2);
    const deleted = await me.createTask(newTask({ subtasks: subs(1) }));
    await me.deleteTask(deleted.id);
    const task = await me.createTask(newTask({ subtasks: subs(1) }));

    await expectFull(me.createTask(newTask({ subtasks: subs(2) })), "20,000 subtasks");
    await expectFull(me.updateTask(task.id, { subtasks: subs(3) }), "20,000 subtasks");
    expect((await me.getTask(task.id))?.subtasks).toHaveLength(1);
    await me.updateTask(task.id, { subtasks: subs(2) });
    await expectFull(me.restoreTask(deleted.id), "20,000 subtasks");
    // Nothing of a refused task is left.
    expect(await countOf(tasks)).toBe(2);
  });

  it("measures the text in bytes, across tasks, subtasks and series", async () => {
    await fillTasks(1, { notes: "x".repeat(ACCOUNT_MAX.textBytes - 11) }); // + the title = 10 left
    const task = await me.createTask(newTask({ title: "ää", subtasks: subs(1, "ä") })); // 6 bytes
    await expectFull(me.updateTask(task.id, { notes: "12345" }), "5 MB");
    await expectFull(me.createTaskSeries(newSeries({ title: "12345" }), now), "5 MB");
    await expectFull(me.createTask(newTask({ title: "äää" })), "5 MB");
    expect(await countOf(taskSeries)).toBe(0);
    expect((await me.updateTask(task.id, { notes: "1234" })).notes).toBe("1234");
    // The same size is no growth.
    expect((await me.updateTask(task.id, { title: "öö", notes: "4321" })).title).toBe("öö");
  });
});

describe("labels per account (#657)", () => {
  it("refuses a new label, but still finds the existing ones", async () => {
    await fillLabels(ACCOUNT_MAX.labels - 1);
    await expectFull(me.ensureLabels(["label1", "new1", "new2"]), "200 labels");
    expect(await countOf(labels)).toBe(ACCOUNT_MAX.labels - 1);
    await me.ensureLabels(["new1"]);
    await expectFull(me.createLabel({ name: "new2", color: LABEL_COLOR_HEXES[0] }), "200 labels");
    expect((await me.ensureLabels(["label1", "new1"])).labels).toHaveLength(2);
  });
});

describe("series in a full account (#657)", () => {
  const occurrences = (seriesId: string) =>
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.seriesId, seriesId), isNull(tasks.deletedAt)))
      .orderBy(tasks.occurrenceDate);

  it("refuses the 501st series", async () => {
    await fillSeries(ACCOUNT_MAX.taskSeries - 1);
    await me.createTaskSeries(newSeries(), now);
    await expectFull(me.createTaskSeries(newSeries(), now), "500 series");
    expect(await countOf(taskSeries)).toBe(ACCOUNT_MAX.taskSeries);
  });

  it("creates the next tasks that fit and catches up on the next day", async () => {
    await fillTasks(ACCOUNT_MAX.tasks - 3);
    const series = await me.createTaskSeries(newSeries(), now);
    expect((await occurrences(series.id)).map((row) => row.occurrenceDate)).toEqual([
      "2026-10-17",
      "2026-10-18",
      "2026-10-19",
    ]);
    expect(await me.generateOccurrences(now)).toBe(0);

    await db.delete(tasks).where(and(eq(tasks.userId, userId), isNull(tasks.seriesId)));
    await me.ensureOccurrences(now); // the same day: already done
    expect(await occurrences(series.id)).toHaveLength(3);
    await me.ensureOccurrences(tomorrow);
    expect(await occurrences(series.id)).toHaveLength(62);
  });

  it("still loads the task list on a new day", async () => {
    await me.createTaskSeries(newSeries(), now);
    await fillTasks(ACCOUNT_MAX.tasks - 61);
    expect(await me.getTasks()).toHaveLength(ACCOUNT_MAX.tasks); // the real today: a later day
  });

  it("leaves room for the subtasks and the text of each task", async () => {
    const task = await me.createTask(newTask());
    await fillSubtasks(task.id, ACCOUNT_MAX.subtasks - 5);
    const two = newSeries({ subtaskTemplate: [{ title: "a" }, { title: "b" }] });
    expect(await occurrences((await me.createTaskSeries(two, now)).id)).toHaveLength(2);

    await db.delete(tasks).where(eq(tasks.userId, userId));
    await db.delete(taskSeries).where(eq(taskSeries.userId, userId));
    await fillTasks(1, { notes: "x".repeat(ACCOUNT_MAX.textBytes - 1 - 35) });
    const ten = await me.createTaskSeries(newSeries({ title: "0123456789" }), now);
    expect(await occurrences(ten.id)).toHaveLength(2); // the series itself takes 10 bytes too
  });

  it("resumes a series without tasks while the account is full", async () => {
    const series = await me.createTaskSeries(newSeries({ active: false }), now);
    await fillTasks(ACCOUNT_MAX.tasks);
    expect((await me.updateTaskSeries(series.id, { active: true }, now)).active).toBe(true);
    expect(await occurrences(series.id)).toHaveLength(0);
  });

  it("edits a series in a full account without adding tasks", async () => {
    const series = await me.createTaskSeries(newSeries({ title: "Long title" }), now);
    const [first, second] = await occurrences(series.id);
    await me.deleteTask(first.id);
    await me.deleteTask(second.id);
    await fillTasks(ACCOUNT_MAX.tasks - 59 - 1);

    await me.updateTaskSeriesAndRegenerate(series.id, { title: "Short" }, now);
    const rows = await occurrences(series.id);
    // One deleted task fits again, the other stays deleted.
    expect(rows).toHaveLength(60);
    expect(rows[0].occurrenceDate).toBe("2026-10-17");
    expect(new Set(rows.map((row) => row.title))).toEqual(new Set(["Short"]));
    expect(await countOf(tasks)).toBe(ACCOUNT_MAX.tasks);
  });

  it("uses the places of the tasks an edit removes", async () => {
    const series = await me.createTaskSeries(
      newSeries({ recurrence: { frequency: "weekly", interval: 1, daysOfWeek: [1] } }),
      now,
    );
    const before = await occurrences(series.id);
    await fillTasks(ACCOUNT_MAX.tasks - before.length);
    const recurrence = { frequency: "weekly" as const, interval: 1, daysOfWeek: [2] };
    await me.updateTaskSeriesAndRegenerate(series.id, { recurrence }, now);
    const after = await occurrences(series.id);
    expect(after.length).toBeGreaterThan(0);
    expect(after.length).toBeLessThanOrEqual(before.length);
    expect(after.every((row) => !before.some((old) => old.id === row.id))).toBe(true);
  });

  it("refuses an edit whose tasks would pass a limit, and changes nothing", async () => {
    const series = await me.createTaskSeries(newSeries({ title: "abc" }), now);
    await fillTasks(1, { notes: "x".repeat(ACCOUNT_MAX.textBytes - 62 * 3 - 1 - 20) });
    const edit = me.updateTaskSeriesAndRegenerate(series.id, { title: "abcd" }, now); // + 62 bytes
    await expectFull(edit, "5 MB");
    expect((await me.getTaskSeries(series.id))?.title).toBe("abc");

    await db.delete(tasks).where(and(eq(tasks.userId, userId), isNull(tasks.seriesId)));
    const other = await me.createTask(newTask());
    await fillSubtasks(other.id, ACCOUNT_MAX.subtasks - 60);
    const template = { subtaskTemplate: [{ title: "a" }] }; // 61 tasks
    await expectFull(me.updateTaskSeriesAndRegenerate(series.id, template, now), "20,000 subtasks");
    expect(await subtaskCount()).toBe(ACCOUNT_MAX.subtasks - 60);
  });
});

describe("backup above a limit (#657)", () => {
  const backup = (list: ReturnType<typeof makeTask>[]) => ({
    tasks: list,
    taskSeries: [],
    labels: [],
    settings: DEFAULT_APP_SETTINGS,
  });
  const messagesOf = async (write: Promise<void>) => {
    const error = await write.then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(ValidationError);
    return (error as ValidationError).issues.map((issue) => issue.message);
  };

  it("refuses too many subtasks or too much text and keeps the account", async () => {
    await me.createTask(newTask({ title: "Mine" }));
    const many = Array.from({ length: 41 }, (_, i) =>
      makeTask({ id: `t${i}`, subtasks: subs(i < 40 ? 500 : 1) }),
    );
    expect(await messagesOf(me.importAll(backup(many)))).toEqual([
      "The backup has 20001 subtasks; at most 20000 can be imported.",
    ]);
    const notes = "ä".repeat(10_000); // 20,000 bytes
    const big = Array.from({ length: 263 }, (_, i) => makeTask({ id: `t${i}`, notes }));
    expect(await messagesOf(me.importAll(backup(big)))).toEqual([
      "The backup has more than 5 MB of text in titles, subtasks and notes.",
    ]);
    expect((await me.getTasks()).map((task) => task.title)).toEqual(["Mine"]);
  });

  it("replaces a full account with a full backup", async () => {
    await fillTasks(ACCOUNT_MAX.tasks);
    const list = Array.from({ length: ACCOUNT_MAX.tasks }, (_, i) => makeTask({ id: `t${i}` }));
    await me.importAll(backup(list));
    expect(await countOf(tasks)).toBe(ACCOUNT_MAX.tasks);
    expect(await db.$count(appSettings, eq(appSettings.userId, userId))).toBe(1);
  });
});
