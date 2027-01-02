import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_MAX } from "@/lib/constants/limits";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import type { BackupData } from "@/lib/domain/backup";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import { makeLabel, makeSeries, makeTask } from "@/lib/test/factories";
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

/** `n` labels on tasks titled "filler", up to 200 each; creates the account's 200 labels first. */
async function fillLinks(n: number, { deleted = false } = {}) {
  if ((await countOf(labels)) === 0) await fillLabels(ACCOUNT_MAX.labels);
  await db.execute(sql`
    with new_tasks as (
      insert into tasks (id, user_id, title, deleted_at)
      select gen_random_uuid(), ${userId}, 'filler', case when ${deleted}::boolean then now() end
      from generate_series(1, ceil(${n}::numeric / 200)::int)
      returning id
    )
    insert into task_labels (task_id, label_id)
    select new_tasks.id, labels.id from new_tasks cross join labels
    where labels.user_id = ${userId}
    order by new_tasks.id, labels.id
    limit ${n}::int`);
}
const labelIds = async (n: number) => (await me.getLabels()).slice(0, n).map((label) => label.id);
/** Every stored link of rows that aren't deleted. */
async function linkCount() {
  const onTasks = await db
    .select({ id: taskLabels.labelId })
    .from(taskLabels)
    .innerJoin(tasks, eq(tasks.id, taskLabels.taskId))
    .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt)));
  const onSeries = await db
    .select({ id: seriesLabels.labelId })
    .from(seriesLabels)
    .innerJoin(taskSeries, eq(taskSeries.id, seriesLabels.seriesId))
    .where(and(eq(taskSeries.userId, userId), isNull(taskSeries.deletedAt)));
  return onTasks.length + onSeries.length;
}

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

const occurrences = (seriesId: string) =>
  db
    .select()
    .from(tasks)
    .where(and(eq(tasks.seriesId, seriesId), isNull(tasks.deletedAt)))
    .orderBy(tasks.occurrenceDate);

describe("series in a full account (#657)", () => {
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

describe("labels on tasks and series per account (#657)", () => {
  const MAX = ACCOUNT_MAX.labelLinks;
  const LIMIT = "20,000 labels on tasks and series";

  it("gives away the last places and refuses a new, a changed and a restored task", async () => {
    await fillLinks(MAX - 3);
    const [a, b, c] = await labelIds(3);
    const deleted = await me.createTask(newTask({ labelIds: [a] }));
    await me.deleteTask(deleted.id);
    const task = await me.createTask(newTask({ labelIds: [a] }));

    await expectFull(me.createTask(newTask({ labelIds: [a, b, c] })), LIMIT);
    await expectFull(
      me.updateTask(task.id, { labelIds: [a, b, c, (await labelIds(4))[3]] }),
      LIMIT,
    );
    expect((await me.getTask(task.id))?.labelIds).toEqual([a]);
    await me.updateTask(task.id, { labelIds: [a, b, c] });
    expect(await linkCount()).toBe(MAX);
    await expectFull(me.restoreTask(deleted.id), LIMIT);
    expect(await me.getTask(deleted.id)).toBeUndefined();

    // Other labels, the same number: no growth. Fewer make room again.
    await me.updateTask(task.id, { labelIds: (await labelIds(6)).slice(3) });
    await me.updateTask(task.id, { labelIds: [c] });
    expect((await me.restoreTask(deleted.id)).labelIds).toEqual([a]);
  });

  it("counts what is stored: each label once, none that was deleted meanwhile", async () => {
    await fillLinks(MAX - 1);
    const [a, b] = await labelIds(2);
    await db.update(labels).set({ deletedAt: new Date() }).where(eq(labels.id, b));
    const task = await me.createTask(newTask({ labelIds: [a, a, b] }));
    expect(task.labelIds).toEqual([a]);
    expect(await linkCount()).toBe(MAX);
  });

  it("counts a link to a deleted label as long as it is stored", async () => {
    await fillLinks(MAX);
    const [a, b] = await labelIds(2);
    await db.update(labels).set({ deletedAt: new Date() }).where(eq(labels.id, b));
    await expectFull(me.createTask(newTask({ labelIds: [a] })), LIMIT);
    await db.update(labels).set({ deletedAt: null }).where(eq(labels.id, b));
    await me.deleteLabel(b);
    await expect(me.createTask(newTask({ labelIds: [a] }))).resolves.toBeTruthy();
  });

  it("counts neither deleted tasks and series nor those of other users", async () => {
    await fillLinks(MAX, { deleted: true });
    const [a] = await labelIds(1);
    const series = await me.createTaskSeries(newSeries({ labelIds: [a], active: false }), now);
    await me.deleteTaskSeriesAndOccurrences(series.id);
    const first = { userId, me };
    userId = await createTestUser(db);
    me = services({ db, userId, source: "ui" });
    await fillLinks(MAX);
    ({ userId, me } = first);
    await expect(me.createTask(newTask({ labelIds: [a] }))).resolves.toBeTruthy();
    expect(await linkCount()).toBe(1);
  });

  it("doesn't count the labels of a deleted series", async () => {
    await fillLabels(ACCOUNT_MAX.labels);
    const ids = await labelIds(2);
    const series = await me.createTaskSeries(newSeries({ labelIds: ids, active: false }), now);
    await me.deleteTaskSeriesAndOccurrences(series.id);
    await fillLinks(MAX - 1);
    await expect(me.createTask(newTask({ labelIds: [ids[0]] }))).resolves.toBeTruthy();
  });

  it("doesn't count the labels of another user's series", async () => {
    const other = services({ db, userId: await createTestUser(db), source: "ui" });
    await other.updateSettings({ timeZone: "Europe/Berlin" });
    await other.ensureLabels(["one", "two"]);
    const theirs = (await other.getLabels()).map((label) => label.id);
    await other.createTaskSeries(newSeries({ labelIds: theirs, active: false }), now);
    await fillLinks(MAX - 1);
    const [a] = await labelIds(1);
    await expect(me.createTask(newTask({ labelIds: [a] }))).resolves.toBeTruthy();
  });

  it("stays usable above the limit", async () => {
    await fillLabels(ACCOUNT_MAX.labels);
    const [a, b, c] = await labelIds(3);
    const task = await me.createTask(newTask({ title: "Long title", labelIds: [a, b] }));
    const series = await me.createTaskSeries(newSeries({ labelIds: [a, b] }), now);
    await fillLinks(MAX + 5);

    expect((await me.updateTask(task.id, { status: "done" })).status).toBe("done");
    await me.updateTask(task.id, { title: "An even longer title", labelIds: [b, c] });
    await expectFull(me.updateTask(task.id, { labelIds: [a, b, c] }), LIMIT);
    expect((await me.updateTask(task.id, { labelIds: [b] })).labelIds).toEqual([b]);
    await me.updateTaskSeriesAndRegenerate(series.id, { title: "Other", labelIds: [a] }, now);
    expect(new Set((await occurrences(series.id)).map((row) => row.title))).toEqual(
      new Set(["Other"]),
    );
    await me.createTask(newTask());
    expect((await me.ensureLabels(["label1"])).created).toEqual([]);
    await me.deleteLabel(c);
    await me.deleteTask(task.id);
    expect(await linkCount()).toBeGreaterThan(MAX - 200);
  });

  it("creates the tasks of a series that fit, and the rest once there is room", async () => {
    await fillLinks(MAX - 9);
    const ids = await labelIds(2);
    const series = await me.createTaskSeries(newSeries({ labelIds: ids }), now);
    // 2 for the series, 2 for each task: the last place stays free.
    expect((await occurrences(series.id)).map((row) => row.occurrenceDate)).toEqual([
      "2026-10-17",
      "2026-10-18",
      "2026-10-19",
    ]);
    expect(await linkCount()).toBe(MAX - 1);
    await expectFull(me.createTaskSeries(newSeries({ labelIds: ids }), now), LIMIT);

    await db.delete(tasks).where(eq(tasks.title, "filler"));
    await me.ensureOccurrences(now); // the first daily run of this day
    expect(await occurrences(series.id)).toHaveLength(61);
    await fillLinks(MAX - (await linkCount()));
    await me.ensureOccurrences(tomorrow);
    expect(await occurrences(series.id)).toHaveLength(61);
    expect(await linkCount()).toBe(MAX);
  });

  it("refuses new labels for a series when its tasks have no room, and changes nothing", async () => {
    await fillLabels(ACCOUNT_MAX.labels);
    const [a, b] = await labelIds(2);
    const series = await me.createTaskSeries(newSeries({ labelIds: [a] }), now); // 1 + 61
    await fillLinks(MAX - 62 - 61);
    const more = { labelIds: [a, b] }; // + 62
    await expectFull(me.updateTaskSeriesAndRegenerate(series.id, more, now), LIMIT);
    expect((await me.getTaskSeries(series.id))?.labelIds).toEqual([a]);
    expect(await linkCount()).toBe(MAX - 61);

    await fillLinks(61);
    await expectFull(me.updateTaskSeries(series.id, more, now), LIMIT);
    await me.updateTaskSeriesAndRegenerate(series.id, { labelIds: [b] }, now);
    expect(await linkCount()).toBe(MAX);
  });

  it("brings back only as many deleted tasks of a series as fit", async () => {
    await fillLabels(ACCOUNT_MAX.labels);
    const ids = await labelIds(2);
    const series = await me.createTaskSeries(newSeries({ labelIds: ids }), now);
    for (const { id } of (await occurrences(series.id)).slice(0, 2)) await me.deleteTask(id);
    await fillLinks(MAX - (await linkCount()) - 3);
    await me.updateTaskSeriesAndRegenerate(series.id, { title: "Other" }, now);
    const rows = await occurrences(series.id);
    expect(rows).toHaveLength(60);
    expect(rows[0].occurrenceDate).toBe("2026-10-17");
    expect(await linkCount()).toBe(MAX - 1);
  });
});

describe("backup above a limit (#657)", () => {
  const backup = (
    list: ReturnType<typeof makeTask>[],
    rest: Partial<Pick<BackupData, "taskSeries" | "labels">> = {},
  ) => ({
    tasks: list,
    taskSeries: [],
    labels: [],
    settings: DEFAULT_APP_SETTINGS,
    ...rest,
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

  it("counts the labels on tasks and series together and keeps the account", async () => {
    await me.createTask(newTask({ title: "Mine" }));
    const list = Array.from({ length: 200 }, (_, i) => makeLabel({ id: `l${i}`, name: `l${i}` }));
    const all = list.map((label) => label.id);
    const series = makeSeries({
      id: "s1",
      labelIds: all.slice(0, 2),
      startDate: now.toISOString(),
      recurrence: { frequency: "daily", interval: 1 },
    });
    const file = (last: number) =>
      backup(
        Array.from({ length: 100 }, (_, i) =>
          makeTask({ id: `t${i}`, labelIds: i < 99 ? all : all.slice(0, last) }),
        ),
        { labels: list, taskSeries: [series] },
      );
    expect(await messagesOf(me.importAll(file(199)))).toEqual([
      "The backup has 20001 labels on tasks and series; at most 20000 can be imported.",
    ]);
    expect((await me.getTasks()).map((task) => task.title)).toEqual(["Mine"]);

    // Exactly the limit fits; the tasks of the series find no room afterwards.
    await me.importAll(file(198), now);
    expect(await linkCount()).toBe(ACCOUNT_MAX.labelLinks);
    expect(await countOf(tasks)).toBe(100);
  });

  it("replaces a full account with a full backup", async () => {
    await fillTasks(ACCOUNT_MAX.tasks);
    const list = Array.from({ length: ACCOUNT_MAX.tasks }, (_, i) => makeTask({ id: `t${i}` }));
    await me.importAll(backup(list));
    expect(await countOf(tasks)).toBe(ACCOUNT_MAX.tasks);
    expect(await db.$count(appSettings, eq(appSettings.userId, userId))).toBe(1);
  });
});
