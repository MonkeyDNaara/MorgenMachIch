import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import { localDayIn } from "@/lib/domain/occurrencePlan";
import { makeTask } from "@/lib/test/factories";
import {
  dashboardEntries,
  exercises,
  labels,
  subtasks,
  taskLabels,
  taskSeries,
  tasks,
  trainings,
  workouts,
} from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { NotFoundError } from "@/server/services/errors";
import { purgeDeleted } from "@/server/services/purge";
import { services, type Services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newExercise, newSeries, newTraining, newWorkout } from "@/server/test/fixtures";

const DAY = 86_400_000;
const ZONE = "Europe/Berlin";
const [RED] = LABEL_COLOR_HEXES;

let db: Database;
let close: () => Promise<void>;
let me: Services;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

async function newUser(name: string): Promise<Services> {
  const api = services({ db, userId: await createTestUser(db, name), source: "ui" });
  await api.updateSettings({ timeZone: ZONE });
  return api;
}
beforeEach(async () => {
  me = await newUser("Me");
});

type SoftDeleted =
  | typeof dashboardEntries
  | typeof tasks
  | typeof taskSeries
  | typeof labels
  | typeof exercises
  | typeof trainings
  | typeof workouts;

/** Moves a row's deletion `ms` into the past (or marks it as deleted then). */
async function deletedAgo(table: SoftDeleted, id: string, ms: number, now = Date.now()) {
  const at = new Date(now - ms);
  await db.update(table).set({ deletedAt: at, updatedAt: at }).where(eq(table.id, id));
}

const exists = async (table: SoftDeleted, id: string) =>
  (await db.select({ id: table.id }).from(table).where(eq(table.id, id))).length === 1;

const occurrencesOf = (seriesId: string) =>
  db
    .select({ id: tasks.id, day: tasks.occurrenceDate, deletedAt: tasks.deletedAt })
    .from(tasks)
    .where(eq(tasks.seriesId, seriesId))
    .orderBy(tasks.occurrenceDate);

async function dailySeries(active = true) {
  const series = await me.createTaskSeriesWithOccurrences(
    newSeries({
      recurrence: { frequency: "daily", interval: 1 },
      startDate: new Date(Date.now() - 60 * DAY).toISOString(),
    }),
  );
  if (!active) await me.updateTaskSeries(series.id, { active: false });
  return series;
}

describe("purgeDeleted", () => {
  it("removes a task deleted more than 30 days ago with its subtasks and links", async () => {
    const label = await me.createLabel({ name: "Home", color: RED });
    const task = await me.createTask(
      makeTask({
        title: "Old",
        labelIds: [label.id],
        subtasks: [{ id: crypto.randomUUID(), title: "Step", done: false }],
      }),
    );
    await deletedAgo(tasks, task.id, 30 * DAY + 60_000);

    await purgeDeleted(db);
    expect(await exists(tasks, task.id)).toBe(false);
    expect(await db.select().from(subtasks).where(eq(subtasks.taskId, task.id))).toEqual([]);
    expect(await db.select().from(taskLabels).where(eq(taskLabels.taskId, task.id))).toEqual([]);
    expect((await me.getLabels()).map((l) => l.id)).toEqual([label.id]);
    await expect(me.restoreTask(task.id)).rejects.toThrow(NotFoundError);
  });

  it("removes a dashboard entry deleted more than 30 days ago, keeps newer and live ones (#426)", async () => {
    const note = (body: string) =>
      me.createDashboardEntry({ date: "2026-12-01", kind: "note", title: null, body }, "ui");
    const [old, recent, live] = [await note("old"), await note("recent"), await note("live")];
    await deletedAgo(dashboardEntries, old.id, 30 * DAY + 60_000);
    await deletedAgo(dashboardEntries, recent.id, 29 * DAY);

    expect((await purgeDeleted(db)).dashboardEntries).toBe(1);
    expect(await exists(dashboardEntries, old.id)).toBe(false);
    expect(await exists(dashboardEntries, recent.id)).toBe(true);
    expect(await exists(dashboardEntries, live.id)).toBe(true);
  });

  it("keeps rows up to exactly 30 days, and those can still be restored", async () => {
    const now = new Date();
    const task = await me.createTask(makeTask({ title: "Recent" }));
    const series = await dailySeries();
    const label = await me.createLabel({ name: "Recent", color: RED });
    await deletedAgo(tasks, task.id, 30 * DAY, now.getTime());
    await deletedAgo(taskSeries, series.id, 30 * DAY, now.getTime());
    await deletedAgo(labels, label.id, 30 * DAY, now.getTime());

    await purgeDeleted(db, now);
    expect(await exists(taskSeries, series.id)).toBe(true);
    expect(await exists(labels, label.id)).toBe(true);
    expect((await me.restoreTask(task.id)).title).toBe("Recent");

    await deletedAgo(tasks, task.id, 30 * DAY + 1, now.getTime());
    await deletedAgo(taskSeries, series.id, 30 * DAY + 1, now.getTime());
    await deletedAgo(labels, label.id, 30 * DAY + 1, now.getTime());
    await purgeDeleted(db, now);
    expect(await exists(tasks, task.id)).toBe(false);
    expect(await exists(taskSeries, series.id)).toBe(false);
    expect(await exists(labels, label.id)).toBe(false);
  });

  it("never touches live rows, however old they are", async () => {
    const label = await me.createLabel({ name: "Live", color: RED });
    const task = await me.createTask(makeTask({ title: "Live", labelIds: [label.id] }));
    const series = await dailySeries();
    const old = new Date(Date.now() - 400 * DAY);
    await db.update(tasks).set({ createdAt: old, updatedAt: old }).where(eq(tasks.id, task.id));
    const before = (await occurrencesOf(series.id)).length;

    await purgeDeleted(db);
    expect((await me.getTask(task.id))?.labelIds).toEqual([label.id]);
    expect(await occurrencesOf(series.id)).toHaveLength(before);
    expect(await me.getTaskSeries(series.id)).toBeDefined();
  });

  it("purges every account and returns only counts", async () => {
    const other = await newUser("Other");
    const mine = await me.createTask(makeTask({ title: "Mine" }));
    const theirs = await other.createTask(makeTask({ title: "Theirs" }));
    const kept = await other.createTask(makeTask({ title: "Kept" }));
    const label = await other.createLabel({ name: "Gone", color: RED });
    await purgeDeleted(db);
    await deletedAgo(tasks, mine.id, 31 * DAY);
    await deletedAgo(tasks, theirs.id, 31 * DAY);
    await deletedAgo(labels, label.id, 31 * DAY);

    expect(await purgeDeleted(db)).toEqual({
      tasks: 2,
      taskSeries: 0,
      labels: 1,
      dashboardEntries: 0,
    });
    expect((await other.getTasks()).map((t) => t.id)).toEqual([kept.id]);
    expect(await purgeDeleted(db)).toEqual({
      tasks: 0,
      taskSeries: 0,
      labels: 0,
      dashboardEntries: 0,
    });
  });

  it.each([
    ["active", true],
    ["paused", false],
  ])(
    "keeps a deleted future occurrence of an %s series, so it never comes back",
    async (_, active) => {
      const series = await dailySeries(active);
      const target = (await occurrencesOf(series.id)).at(5)!;
      await deletedAgo(tasks, target.id, 40 * DAY);

      await purgeDeleted(db);
      expect(await exists(tasks, target.id)).toBe(true);
      if (!active) await me.updateTaskSeries(series.id, { active: true });
      await me.generateOccurrences();
      expect((await me.getTasks()).some((t) => t.id === target.id)).toBe(false);
      const sameDay = (await occurrencesOf(series.id)).filter((o) => o.day === target.day);
      expect(sameDay).toHaveLength(1);
    },
  );

  it("removes a deleted occurrence once its day is over in every time zone", async () => {
    const series = await dailySeries();
    const target = (await occurrencesOf(series.id)).at(3)!;
    // The day ends last in UTC-12: at noon UTC of the following day.
    const over = Date.parse(`${target.day}T12:00:00Z`) + DAY;
    await deletedAgo(tasks, target.id, 40 * DAY, over);

    await purgeDeleted(db, new Date(over - 1));
    expect(await exists(tasks, target.id)).toBe(true);
    expect(localDayIn("Etc/GMT+12", new Date(over - 1))).toBe(target.day);
    await purgeDeleted(db, new Date(over));
    expect(await exists(tasks, target.id)).toBe(false);
  });

  it("removes a series deleted with all its occurrences, future ones included", async () => {
    const series = await dailySeries();
    const rows = await occurrencesOf(series.id);
    await me.deleteTaskSeriesAndOccurrences(series.id);
    for (const row of rows) await deletedAgo(tasks, row.id, 31 * DAY);
    await deletedAgo(taskSeries, series.id, 31 * DAY);

    await purgeDeleted(db);
    expect(await exists(taskSeries, series.id)).toBe(false);
    const left = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        inArray(
          tasks.id,
          rows.map((row) => row.id),
        ),
      );
    expect(left).toEqual([]);
  });

  it("keeps the tasks that were kept from a deleted series", async () => {
    const series = await dailySeries();
    const count = (await occurrencesOf(series.id)).length;
    await me.deleteTaskSeriesKeepingTasks(series.id);
    await deletedAgo(taskSeries, series.id, 31 * DAY);

    await purgeDeleted(db);
    expect(await exists(taskSeries, series.id)).toBe(false);
    const kept = await me.getTasks();
    expect(kept).toHaveLength(count);
    expect(kept.every((task) => task.seriesId === null)).toBe(true);
  });

  // PGlite has one connection, so a real lock conflict can't be tested here.
  it("waits at most 500 ms for a locked row, only inside its own transaction", async () => {
    await db.execute(sql`create table seen_timeout (value text)`);
    await db.execute(sql`
      create function note_timeout() returns trigger language plpgsql as $$
      begin
        insert into seen_timeout values (current_setting('lock_timeout'));
        return old;
      end $$`);
    await db.execute(sql`
      create trigger note_timeout before delete on tasks for each row execute function note_timeout()`);
    try {
      const task = await me.createTask(makeTask({ title: "Old" }));
      await deletedAgo(tasks, task.id, 31 * DAY);
      await purgeDeleted(db);
      const seen = await db.execute(sql`select distinct value from seen_timeout`);
      expect(seen).toMatchObject({ rows: [{ value: "500ms" }] });
      const after = await db.execute(sql`select current_setting('lock_timeout') as value`);
      expect(after).toMatchObject({ rows: [{ value: "0" }] });
    } finally {
      await db.execute(sql`drop trigger note_timeout on tasks`);
      await db.execute(sql`drop function note_timeout()`);
      await db.execute(sql`drop table seen_timeout`);
    }
  });

  it("leaves deleted training data alone (#429)", async () => {
    const exercise = await me.createExercise(newExercise());
    const training = await me.createTraining(
      newTraining({ exercises: [{ exerciseId: exercise.id, reps: 10, weightKg: null }] }),
    );
    const workout = await me.createWorkout(newWorkout());
    await deletedAgo(exercises, exercise.id, 90 * DAY);
    await deletedAgo(trainings, training.id, 90 * DAY);
    await deletedAgo(workouts, workout.id, 90 * DAY);

    await purgeDeleted(db);
    expect(await exists(exercises, exercise.id)).toBe(true);
    expect(await exists(trainings, training.id)).toBe(true);
    expect(await exists(workouts, workout.id)).toBe(true);
  });
});
