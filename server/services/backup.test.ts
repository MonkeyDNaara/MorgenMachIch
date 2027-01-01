import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleData } from "@/server/test/sampleData";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import {
  BACKUP_APP_NAME,
  buildBackup,
  parseBackup,
  serializeBackup,
  type BackupData,
} from "@/lib/domain/backup";
import { makeLabel, makeSeries, makeTask } from "@/lib/test/factories";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import {
  appSettings,
  dashboardEntries,
  exercises,
  labels,
  tasks,
  trainings,
  workouts,
} from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { backupProblems, backupServices, IMPORT_MAX } from "@/server/services/backup";
import { NOTES_MAX } from "@/lib/types/api";
import { ValidationError } from "@/server/services/errors";
import { labelServices } from "@/server/services/labels";
import { settingsServices } from "@/server/services/settings";
import { services } from "@/server/services";
import { newSeries, newSet, newTask, newTraining, newWorkout } from "@/server/test/fixtures";
import { taskServices } from "@/server/services/tasks";
import { createTestDb, createTestUser } from "@/server/test/db";

let db: Database;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let close: () => Promise<void>;
let userId: string;
let backup: ReturnType<typeof backupServices>;
let taskApi: ReturnType<typeof taskServices>;

/** The browser and the settings share one zone — like a real user (#309). */
const runtimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const now = new Date();

async function newUser(name = "Me") {
  const id = await createTestUser(db, name);
  const ctx = { db, userId: id, source: "ui" as const };
  await settingsServices(ctx).updateSettings({ timeZone: runtimeZone });
  return { id, ctx, backup: backupServices(ctx), tasks: taskServices(ctx) };
}

beforeAll(async () => {
  ({ db, client, close } = await createTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  const user = await newUser();
  ({ id: userId, backup, tasks: taskApi } = user);
});

/**
 * Ids change on import, so data is compared by content: labels by name, series by title
 * and start, tasks with their label names and series title instead of ids.
 */
function normalize(data: BackupData) {
  const without = <T extends object, K extends keyof T>(item: T, ...keys: K[]) => {
    const copy = { ...item };
    for (const key of keys) delete copy[key];
    return copy as Omit<T, K>;
  };
  const labelName = new Map(data.labels.map((l) => [l.id, l.name]));
  const seriesKey = new Map(data.taskSeries.map((s) => [s.id, `${s.title}|${s.startDate}`]));
  /** JSON with sorted keys, so property order (mapper vs. sample builder) doesn't matter. */
  const sortKeys = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sortKeys)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, v]) => [k, sortKeys(v)]),
          )
        : value;
  const sortJson = <T>(items: T[]) => items.map((i) => JSON.stringify(sortKeys(i))).sort();
  return {
    labels: sortJson(data.labels.map((label) => without(label, "id"))),
    taskSeries: sortJson(
      data.taskSeries.map((series) => ({
        ...without(series, "id", "updatedAt"),
        labelIds: series.labelIds.map((id) => labelName.get(id)).sort(),
      })),
    ),
    tasks: sortJson(
      data.tasks.map((task) => ({
        // Import stamps `updatedAt` with the import time, so the changes feed (#456) sees it.
        ...without(task, "id", "updatedAt"),
        labelIds: task.labelIds.map((id) => labelName.get(id)).sort(),
        seriesId: task.seriesId && seriesKey.get(task.seriesId),
        subtasks: task.subtasks.map((subtask) => without(subtask, "id")),
      })),
    ),
    statsSince: data.settings.statsSince,
  };
}

const sample = (): BackupData => ({
  ...buildSampleData(now),
  settings: { ...DEFAULT_APP_SETTINGS, statsSince: "2026-09-01T00:00:00.000Z" },
});

const NO_DATA = { tasks: 0, taskSeries: 0, labels: 0, dashboardEntries: 0, dashboardItems: 0 };

describe("importAll / exportAll", () => {
  it("round-trips the demo data without loss", async () => {
    const data = sample();
    const importStart = new Date().toISOString();
    await backup.importAll(data, now);
    const exported = await backup.exportAll();
    expect(normalize(exported)).toEqual(normalize(data));
    // Every imported row counts as changed now (#456); `createdAt` keeps the history.
    for (const row of [...exported.tasks, ...exported.taskSeries]) {
      expect(row.updatedAt >= importStart).toBe(true);
    }
    expect(await backup.getDataCounts()).toEqual({
      tasks: data.tasks.length,
      taskSeries: data.taskSeries.length,
      labels: data.labels.length,
      dashboardEntries: 0,
      dashboardItems: 0,
    });
  });

  it("gives every row a fresh id, so two users can import the same file", async () => {
    const data = sample();
    await backup.importAll(data, now);
    const second = await newUser("Second");
    await second.backup.importAll(data, now);

    const mine = await backup.exportAll();
    const theirs = await second.backup.exportAll();
    expect(normalize(theirs)).toEqual(normalize(mine));
    const myIds = new Set(mine.tasks.map((t) => t.id));
    expect(theirs.tasks.some((t) => myIds.has(t.id))).toBe(false);
    expect(mine.tasks.some((t) => data.tasks[0].id === t.id)).toBe(false);
  });

  it("imports a v1 file (no settings, no sortOrder) with ids that aren't uuids", async () => {
    const label = makeLabel({ id: "l1", name: "Work", color: LABEL_COLOR_HEXES[2] });
    const task = makeTask({ id: "t1", title: "Old", labelIds: ["l1"], dueDate: null });
    const v1 = JSON.stringify({
      app: BACKUP_APP_NAME,
      version: 1,
      exportedAt: now.toISOString(),
      data: { tasks: [{ ...task, sortOrder: undefined }], taskSeries: [], labels: [label] },
    });
    const parsed = parseBackup(v1);
    if (!parsed.ok) throw new Error(parsed.errors.join("\n"));
    await backup.importAll(parsed.backup.data, now);

    const [imported] = await taskApi.getTasks();
    expect(imported).toMatchObject({ title: "Old", sortOrder: null });
    const [importedLabel] = await labelServices({ db, userId, source: "ui" }).getLabels();
    expect(imported.labelIds).toEqual([importedLabel.id]);
    const [row] = await db.select().from(tasks).where(eq(tasks.id, imported.id));
    expect(row.source).toBe("import");
  });

  it("keeps one occurrence per series and day, the others become standalone tasks", async () => {
    const series = makeSeries({ id: "s1", active: false });
    const dueDate = "2026-10-20T10:00:00.000Z";
    const data: BackupData = {
      labels: [],
      taskSeries: [series],
      tasks: [
        makeTask({ id: "a", title: "open twin", seriesId: "s1", dueDate }),
        makeTask({
          id: "b",
          title: "done twin",
          seriesId: "s1",
          dueDate,
          status: "done",
          completedAt: dueDate,
        }),
        makeTask({ id: "c", title: "no date", seriesId: "s1", dueDate: null }),
      ],
      settings: DEFAULT_APP_SETTINGS,
    };
    await backup.importAll(data, now);
    const byTitle = new Map((await taskApi.getTasks()).map((t) => [t.title, t]));
    expect(byTitle.get("done twin")?.seriesId).not.toBeNull();
    expect(byTitle.get("done twin")?.completedAt).toBe(dueDate);
    expect(byTitle.get("open twin")?.seriesId).toBeNull();
    expect(byTitle.get("no date")?.seriesId).toBeNull();
  });

  it("replaces everything, tombstones included, and keeps the time zone", async () => {
    await backup.importAll(sample(), now);
    const [first] = await taskApi.getTasks();
    await taskApi.deleteTask(first.id);
    const small: BackupData = {
      labels: [],
      taskSeries: [],
      tasks: [makeTask({ id: "x", title: "Only one" })],
      settings: DEFAULT_APP_SETTINGS,
    };
    await backup.importAll(small, now);
    expect((await taskApi.getTasks()).map((t) => t.title)).toEqual(["Only one"]);
    expect(await db.select().from(tasks).where(eq(tasks.userId, userId))).toHaveLength(1);
    const [settings] = await db.select().from(appSettings).where(eq(appSettings.userId, userId));
    expect(settings).toMatchObject({ timeZone: runtimeZone, statsSince: null });
  });

  it("leaves the old data untouched when the import fails", async () => {
    await backup.importAll(sample(), now);
    const before = await backup.exportAll();

    // References are `parseBackup`'s job in the route (#544); the service still refuses its own
    // checks before writing anything.
    const broken: BackupData = { ...sample(), tasks: [makeTask({ id: "t", dueDate: "soon" })] };
    await expect(backup.importAll(broken, now)).rejects.toBeInstanceOf(ValidationError);

    // A failure inside the transaction (after the wipe) rolls back too.
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tooLong = { ...sample() };
    tooLong.tasks = [...tooLong.tasks, { ...tooLong.tasks[0], id: tooLong.tasks[1].id }];
    await expect(backup.importAll(tooLong, now)).rejects.toThrow();
    spy.mockRestore();

    expect(normalize(await backup.exportAll())).toEqual(normalize(before));
  });

  it("never touches another user's data", async () => {
    const other = await newUser("Other");
    await other.backup.importAll(sample(), now);
    const theirs = await other.backup.exportAll();
    await backup.importAll(sample(), now);
    await backup.deleteAllData();
    expect(normalize(await other.backup.exportAll())).toEqual(normalize(theirs));
  });

  it("exports a file the import accepts while links to a deleted label are left (#612)", async () => {
    const { ctx } = await newUser();
    const api = services(ctx);
    const gone = await api.createLabel({ name: "Gone", color: LABEL_COLOR_HEXES[0] });
    const work = await api.createLabel({ name: "Work", color: LABEL_COLOR_HEXES[1] });
    const labelIds = [gone.id, work.id];
    await api.createTask(newTask({ title: "Single", labelIds }));
    await api.createTaskSeries(newSeries({ labelIds }));
    await db.update(labels).set({ deletedAt: new Date() }).where(eq(labels.id, gone.id));

    const exported = await api.exportAll();
    const parsed = parseBackup(serializeBackup(buildBackup(exported)));
    expect(parsed).toMatchObject({ ok: true });
    expect(exported.labels.map((label) => label.id)).toEqual([work.id]);
    expect(exported.tasks.find((task) => task.title === "Single")?.labelIds).toEqual([work.id]);
    expect(exported.taskSeries[0].labelIds).toEqual([work.id]);
  });

  it("needs a saved time zone", async () => {
    const id = await createTestUser(db);
    const noZone = backupServices({ db, userId: id, source: "ui" });
    await expect(noZone.importAll(sample(), now)).rejects.toMatchObject({
      issues: [{ path: "timeZone" }],
    });
  });
});

describe("invalid dates (#460)", () => {
  it("lists every unparsable date the import would turn into a Date", () => {
    const data: BackupData = {
      tasks: [makeTask({ title: "Pay", dueDate: "soon", completedAt: "x", createdAt: "?" })],
      taskSeries: [makeSeries({ title: "Gym", startDate: "foo" })],
      labels: [makeLabel({ id: "l", name: "work", createdAt: "never" })],
      settings: { ...DEFAULT_APP_SETTINGS, statsSince: "later" },
    };
    expect(backupProblems(data)).toEqual([
      'Task "Pay" has an invalid dueDate.',
      'Task "Pay" has an invalid completedAt.',
      'Task "Pay" has an invalid createdAt.',
      'Series "Gym" has an invalid startDate.',
      'Label "work" has an invalid createdAt.',
      "The settings has an invalid statsSince.",
    ]);
    expect(backupProblems(sample())).toEqual([]);
  });

  it("caps the list like parseBackup", () => {
    const data: BackupData = {
      ...sample(),
      taskSeries: Array.from({ length: 25 }, (_, i) =>
        makeSeries({ id: `s${i}`, title: `S${i}`, startDate: "foo" }),
      ),
      tasks: [],
    };
    const errors = backupProblems(data);
    expect(errors).toHaveLength(21);
    expect(errors[20]).toBe("…and 5 more problems.");
  });

  it("rejects the import with a 422 and leaves the data untouched", async () => {
    await backup.importAll(sample(), now);
    const before = await backup.exportAll();
    const bad: BackupData = {
      ...sample(),
      taskSeries: [makeSeries({ title: "Gym", startDate: "foo" })],
      tasks: [],
    };
    await expect(backup.importAll(bad, now)).rejects.toMatchObject({
      code: "validation",
      issues: [{ path: "", message: 'Series "Gym" has an invalid startDate.' }],
    });
    expect(normalize(await backup.exportAll())).toEqual(normalize(before));
  });
});

describe("caps (#544)", () => {
  it("refuses more rows than IMPORT_MAX and notes over NOTES_MAX", () => {
    const many = <T>(count: number, make: (i: number) => T) =>
      Array.from({ length: count }, (_, i) => make(i));
    const data: BackupData = {
      ...sample(),
      tasks: many(IMPORT_MAX.tasks + 1, (i) => makeTask({ id: `t${i}` })),
      taskSeries: many(IMPORT_MAX.taskSeries + 1, (i) => makeSeries({ id: `s${i}` })),
      labels: many(IMPORT_MAX.labels + 1, (i) => makeLabel({ id: `l${i}`, name: `l${i}` })),
    };
    expect(backupProblems(data).slice(0, 3)).toEqual([
      `The backup has ${IMPORT_MAX.tasks + 1} tasks; at most ${IMPORT_MAX.tasks} can be imported.`,
      `The backup has ${IMPORT_MAX.taskSeries + 1} series; at most ${IMPORT_MAX.taskSeries} can be imported.`,
      `The backup has ${IMPORT_MAX.labels + 1} labels; at most ${IMPORT_MAX.labels} can be imported.`,
    ]);

    const long: BackupData = {
      ...sample(),
      tasks: [makeTask({ title: "Essay", notes: "x".repeat(NOTES_MAX + 1) })],
      taskSeries: [makeSeries({ title: "Diary", notes: "x".repeat(NOTES_MAX + 1) })],
    };
    expect(backupProblems(long)).toEqual([
      `Task "Essay" has notes longer than ${NOTES_MAX} characters.`,
      `Series "Diary" has notes longer than ${NOTES_MAX} characters.`,
    ]);
    const exact: BackupData = { ...sample(), tasks: [makeTask({ notes: "x".repeat(NOTES_MAX) })] };
    expect(backupProblems(exact)).toEqual([]);
  });
});

/** A training with an open session, a completed session with a set, and a deleted session. */
async function addTrainingData(id: string) {
  const api = services({ db, userId: id, source: "ui" });
  const squat = await api.createExercise({ name: "Squat" });
  const training = await api.createTraining(
    newTraining({ exercises: [{ exerciseId: squat.id, reps: 10, weightKg: 14 }] }),
  );
  await api.startTraining(training.id, { date: "2026-12-25" });
  const done = await api.createWorkout(newWorkout({ sets: [newSet(squat.id)] }));
  await api.completeWorkout(done.id);
  await api.deleteWorkout((await api.createWorkout(newWorkout())).id);
}

const trainingRows = async (id: string) =>
  Promise.all(
    [trainings, workouts, exercises].map(
      async (table) => (await db.select().from(table).where(eq(table.userId, id))).length,
    ),
  );

describe("training data (#597)", () => {
  it("is counted apart, without deleted rows", async () => {
    await addTrainingData(userId);
    expect(await backup.getTrainingCounts()).toEqual({ trainings: 1, workouts: 2, exercises: 1 });
    expect(await backup.getDataCounts()).toEqual(NO_DATA);
  });

  // Outside a transaction every parallel query takes its own pool connection.
  it.each(["getDataCounts", "getTrainingCounts"] as const)(
    "%s runs one query at a time (#618)",
    async (count) => {
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
      let running = 0;
      let most = 0;
      let total = 0;
      const spy = vi.spyOn(client, "query").mockImplementation((async (...args: unknown[]) => {
        total++;
        most = Math.max(most, ++running);
        try {
          return await query(...args);
        } finally {
          running--;
        }
      }) as typeof client.query);
      try {
        await backup[count]();
      } finally {
        spy.mockRestore();
      }
      expect(total).toBeGreaterThan(0);
      expect(most).toBe(1);
    },
  );

  it("is deleted with all data, deleted rows included; another user's stays", async () => {
    const other = await newUser("Other");
    await addTrainingData(userId);
    await addTrainingData(other.id);
    await backup.deleteAllData();
    expect(await trainingRows(userId)).toEqual([0, 0, 0]);
    expect(await trainingRows(other.id)).toEqual([1, 3, 1]);
  });

  it("stays unchanged when a backup is imported", async () => {
    await addTrainingData(userId);
    const api = services({ db, userId, source: "ui" });
    const before = [await api.getTrainings(), await api.getWorkouts(), await api.getExercises()];
    await backup.importAll(sample(), now);
    expect([await api.getTrainings(), await api.getWorkouts(), await api.getExercises()]).toEqual(
      before,
    );
  });
});

describe("deleteAllData", () => {
  it("hard-deletes everything, resets the stats start, keeps the time zone", async () => {
    await backup.importAll(sample(), now);
    await backup.deleteAllData();
    expect(await backup.getDataCounts()).toEqual(NO_DATA);
    expect(await db.select().from(tasks).where(eq(tasks.userId, userId))).toEqual([]);
    const [settings] = await db.select().from(appSettings).where(eq(appSettings.userId, userId));
    expect(settings).toMatchObject({
      timeZone: runtimeZone,
      statsSince: null,
      occurrencesGeneratedOn: null,
    });
  });
});

describe("dashboard entries (#426)", () => {
  const day = "2026-12-30";

  /** One entry of every kind; the review is the Improvement Agent's. */
  async function fill(user: Awaited<ReturnType<typeof newUser>>) {
    const api = services(user.ctx);
    await api.putDailyEntry(day, "review", { title: "Tuesday", body: "Good day" }, "improvement");
    await api.createDashboardEntry({ date: day, kind: "note", title: null, body: "Hi" }, "ui");
    await api.replaceDashboardItems(
      "suggestion",
      [{ key: "a", title: "A", reason: "Why", action: "create_task", body: "" }],
      "manager",
    );
    return api;
  }
  const kinds = async (id: string) =>
    (await db.select().from(dashboardEntries).where(eq(dashboardEntries.userId, id)))
      .map((row) => row.kind)
      .sort();

  it("exports and restores reviews and notes with their source, but no suggestions", async () => {
    const from = await newUser("From");
    await fill(from);
    const exported = await from.backup.exportAll();
    expect(exported.dashboardEntries?.map((entry) => entry.kind).sort()).toEqual([
      "note",
      "review",
    ]);

    const parsed = parseBackup(serializeBackup(buildBackup(exported)));
    if (!parsed.ok) throw new Error(parsed.errors.join());
    const to = await newUser("To");
    await to.backup.importAll(parsed.backup.data);
    const without = (data: BackupData) =>
      data.dashboardEntries?.map((entry) => ({ ...entry, id: "" }));
    expect(without(await to.backup.exportAll())).toEqual(without(exported));
  });

  it("counts what a backup holds apart from the lists, without deleted entries or other users'", async () => {
    const user = await newUser();
    const api = await fill(user);
    await fill(await newUser("Other"));
    const gone = await api.createDashboardEntry(
      { date: day, kind: "important", title: null, body: "Gone" },
      "ui",
    );
    await api.deleteDashboardEntry(gone.id);
    expect(await user.backup.getDataCounts()).toEqual({
      ...NO_DATA,
      dashboardEntries: 2,
      dashboardItems: 1,
    });
  });

  it("replaces reviews and notes on import and keeps suggestions", async () => {
    const user = await newUser();
    await fill(user);
    await user.backup.importAll({ ...sample(), dashboardEntries: [] });
    expect(await kinds(user.id)).toEqual(["suggestion"]);
  });

  it("keeps every entry when the file has none of them (before v4)", async () => {
    const user = await newUser();
    await fill(user);
    await user.backup.importAll(sample());
    expect(await kinds(user.id)).toEqual(["note", "review", "suggestion"]);
  });

  it("deletes every entry with all data, only of this user", async () => {
    const user = await newUser();
    const other = await newUser("Other");
    await fill(user);
    await fill(other);
    await user.backup.deleteAllData();
    expect(await kinds(user.id)).toEqual([]);
    expect(await kinds(other.id)).toHaveLength(3);
  });
});
