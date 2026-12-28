import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import { changesCursor } from "@/lib/domain/updatedSince";
import { makeLabel, makeTask } from "@/lib/test/factories";
import type { NewTaskSeries } from "@/lib/types";
import { appSettings, labels, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { CursorTooOldError, ValidationError } from "@/server/services/errors";
import { services, type Services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newWorkout } from "@/server/test/fixtures";

let db: Database;
let close: () => Promise<void>;
let userId: string;
let me: Services;
let other: Services;
const [RED, BLUE] = LABEL_COLOR_HEXES;
const runtimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const DAILY: NewTaskSeries = {
  title: "Stretch",
  priority: "none",
  labelIds: [],
  subtaskTemplate: [],
  recurrence: { frequency: "daily", interval: 1 },
  startDate: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  allDay: false,
  active: true,
};

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

async function newUser(name: string) {
  const id = await createTestUser(db, name);
  const api = services({ db, userId: id, source: "ui" });
  await api.updateSettings({ timeZone: runtimeZone });
  return { id, api };
}

beforeEach(async () => {
  ({ id: userId, api: me } = await newUser("Me"));
  ({ api: other } = await newUser("Other"));
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 3));

/** A cursor strictly between the writes before and after it (stamps are whole ms). */
async function mark(): Promise<string> {
  await tick();
  const at = new Date().toISOString();
  await tick();
  return at;
}

const ids = (list: { id: string }[]) => list.map((item) => item.id).sort();

describe("updatedSince", () => {
  it.each(["yesterday", "2026-11-27", "2026-11-27T10:00:00", ""])(
    "refuses %j with a 422 on the path updatedSince",
    async (value) => {
      for (const feed of [me.listLabelChanges, me.listTaskChanges, me.listTaskSeriesChanges]) {
        const error = await feed(value).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).issues).toEqual([
          expect.objectContaining({ path: "updatedSince" }),
        ]);
      }
    },
  );

  it("hands out the request start minus 5 s as the next cursor", async () => {
    const now = new Date("2026-11-27T10:00:00.000Z");
    const since = "2026-11-27T09:00:00Z";
    expect((await me.listLabelChanges(since, now)).cursor).toBe("2026-11-27T09:59:55.000Z");
    expect((await me.listTaskChanges(since, now)).cursor).toBe(changesCursor(now));
    expect((await me.listTaskSeriesChanges(since, now)).cursor).toBe(changesCursor(now));
  });

  it("returns nothing for a cursor in the future", async () => {
    await me.createLabel({ name: "Home", color: RED });
    await me.createTask(makeTask({ title: "Later" }));
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(await me.listLabelChanges(future)).toMatchObject({ items: [], deleted: [] });
    expect(await me.listTaskChanges(future)).toMatchObject({ items: [], deleted: [] });
  });
});

describe("labels", () => {
  it("reports created, updated and deleted labels; untouched ones stay out", async () => {
    const old = await me.createLabel({ name: "Old", color: RED });
    const since = await mark();
    const created = await me.createLabel({ name: "New", color: BLUE });
    const gone = await me.createLabel({ name: "Gone", color: BLUE });
    await me.deleteLabel(gone.id);

    const feed = await me.listLabelChanges(since);
    expect(ids(feed.items)).toEqual([created.id]);
    expect(feed.deleted).toEqual([{ id: gone.id, deletedAt: expect.any(String) }]);
    expect(feed.items.some((label) => label.id === old.id)).toBe(false);

    await me.updateLabel(old.id, { name: "Renamed" });
    const next = await me.listLabelChanges(since);
    expect(ids(next.items)).toEqual(ids([created, old]));
  });

  it("deleting a label on two tasks reports the label and both tasks exactly once", async () => {
    const label = await me.createLabel({ name: "Family", color: RED });
    const a = await me.createTask(makeTask({ title: "A", labelIds: [label.id] }));
    const b = await me.createTask(makeTask({ title: "B", labelIds: [label.id] }));
    const untouched = await me.createTask(makeTask({ title: "C" }));
    const since = await mark();
    await me.deleteLabel(label.id);

    const labelFeed = await me.listLabelChanges(since);
    expect(labelFeed.deleted.map((d) => d.id)).toEqual([label.id]);
    const taskFeed = await me.listTaskChanges(since);
    expect(taskFeed.items.map((t) => t.id).sort()).toEqual([a.id, b.id].sort());
    expect(taskFeed.items.every((t) => t.labelIds.length === 0)).toBe(true);
    expect(taskFeed.items.some((t) => t.id === untouched.id)).toBe(false);

    const after = await mark();
    expect((await me.listTaskChanges(after)).items).toEqual([]);
    expect((await me.listLabelChanges(after)).deleted).toEqual([]);
  });

  it("stamps a new label with the app clock", async () => {
    const before = new Date();
    const label = await me.createLabel({ name: "Clock", color: RED });
    const [row] = await db.select().from(labels).where(eq(labels.id, label.id));
    expect(row.updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(row.updatedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe("tasks", () => {
  it("reports updates with subtasks and labels, and deletions only as tombstones", async () => {
    const label = await me.createLabel({ name: "Work", color: RED });
    const kept = await me.createTask(makeTask({ title: "Kept" }));
    const removed = await me.createTask(makeTask({ title: "Removed" }));
    const since = await mark();
    await me.updateTask(kept.id, {
      labelIds: [label.id],
      subtasks: [{ id: crypto.randomUUID(), title: "Step", done: false }],
    });
    await me.deleteTask(removed.id);

    const feed = await me.listTaskChanges(since);
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]).toMatchObject({ id: kept.id, labelIds: [label.id] });
    expect(feed.items[0].subtasks.map((s) => s.title)).toEqual(["Step"]);
    expect(feed.deleted).toEqual([{ id: removed.id, deletedAt: expect.any(String) }]);
  });

  it("returns a row again that committed late with an updated_at before the cursor", async () => {
    const now = new Date();
    const { cursor } = await me.listTaskChanges(
      new Date(now.getTime() - 60_000).toISOString(),
      now,
    );
    // A slow transaction started 3 s before the request and committed after it.
    const late = await me.createTask(makeTask({ title: "Late" }));
    await db
      .update(tasks)
      .set({ updatedAt: new Date(now.getTime() - 3_000) })
      .where(eq(tasks.id, late.id));

    const next = await me.listTaskChanges(cursor);
    expect(next.items.map((t) => t.id)).toContain(late.id);
  });

  it("reports a restored tombstone as a live item", async () => {
    const task = await me.createTask(makeTask({ title: "Back" }));
    await me.deleteTask(task.id);
    const since = await mark();
    await db
      .update(tasks)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(tasks.id, task.id));

    const feed = await me.listTaskChanges(since);
    expect(feed.items.map((t) => t.id)).toEqual([task.id]);
    expect(feed.deleted).toEqual([]);
  });

  it("tops up occurrences first, so a new day's tasks show up", async () => {
    const series = await me.createTaskSeries(DAILY);
    // As if the day changed: no occurrences yet, no top-up today.
    await db.delete(tasks).where(eq(tasks.seriesId, series.id));
    await db
      .update(appSettings)
      .set({ occurrencesGeneratedOn: null })
      .where(eq(appSettings.userId, userId));
    const since = await mark();

    const feed = await me.listTaskChanges(since);
    expect(feed.items.length).toBeGreaterThan(0);
    expect(feed.items.every((t) => t.seriesId === series.id)).toBe(true);
  });
});

describe("series", () => {
  it("reports an edited series and, when deleted keeping tasks, its detached occurrences", async () => {
    const series = await me.createTaskSeriesWithOccurrences(DAILY);
    const occurrences = (await me.getTasks()).filter((t) => t.seriesId === series.id);
    expect(occurrences.length).toBeGreaterThan(0);

    const editedAt = await mark();
    await me.updateTaskSeries(series.id, { title: "Stretch more" });
    const edited = await me.listTaskSeriesChanges(editedAt);
    expect(edited.items.map((s) => [s.id, s.title])).toEqual([[series.id, "Stretch more"]]);

    const deletedAt = await mark();
    await me.deleteTaskSeriesKeepingTasks(series.id);
    const seriesFeed = await me.listTaskSeriesChanges(deletedAt);
    expect(seriesFeed.items).toEqual([]);
    expect(seriesFeed.deleted.map((d) => d.id)).toEqual([series.id]);
    const taskFeed = await me.listTaskChanges(deletedAt);
    expect(ids(taskFeed.items)).toEqual(ids(occurrences));
    expect(taskFeed.items.every((t) => t.seriesId === null)).toBe(true);
  });
});

describe("user scope", () => {
  it("never shows another user's rows, live or deleted", async () => {
    const since = await mark();
    const label = await other.createLabel({ name: "Theirs", color: RED });
    const task = await other.createTask(makeTask({ title: "Theirs", labelIds: [label.id] }));
    await other.createTaskSeriesWithOccurrences(DAILY);
    await other.deleteTask(task.id);
    await other.deleteLabel(label.id);

    for (const feed of [
      await me.listLabelChanges(since),
      await me.listTaskChanges(since),
      await me.listTaskSeriesChanges(since),
    ]) {
      expect(feed.items).toEqual([]);
      expect(feed.deleted).toEqual([]);
    }
    expect((await other.listTaskChanges(since)).deleted.map((d) => d.id)).toEqual([task.id]);
  });
});

describe("backup import", () => {
  it("refuses cursors from before the import, for workouts and exercises it doesn't", async () => {
    const workout = await me.createWorkout(newWorkout());
    const since = await mark();
    const label = makeLabel({ id: "l1", name: "Imported", color: RED });
    const task = makeTask({
      id: "t1",
      title: "From file",
      labelIds: ["l1"],
      dueDate: null,
      updatedAt: "2020-01-01T00:00:00.000Z",
    });
    await me.importAll(
      { labels: [label], taskSeries: [], tasks: [task], settings: { id: "app", statsSince: null } },
      new Date(),
    );

    for (const feed of [me.listLabelChanges, me.listTaskChanges, me.listTaskSeriesChanges]) {
      await expect(feed(since)).rejects.toThrow(CursorTooOldError);
    }
    // An import keeps training data, so its feeds go on.
    expect((await me.listExerciseChanges(since)).items).toEqual([]);
    await me.deleteWorkout(workout.id);
    expect(ids((await me.listWorkoutChanges(since)).deleted)).toEqual([workout.id]);

    const fresh = await mark();
    expect(await me.listTaskChanges(fresh)).toMatchObject({ items: [], deleted: [] });
    await me.createLabel({ name: "After", color: BLUE });
    expect((await me.listLabelChanges(fresh)).items.map((l) => l.name)).toEqual(["After"]);
    expect((await me.getTasks())[0]).toMatchObject({
      title: "From file",
      createdAt: task.createdAt,
    });
  });
});

describe("cursors that are too old (#412)", () => {
  const DAY = 86_400_000;
  const ago = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();

  it("refuses tasks, series and labels after 30 days, training data never", async () => {
    const now = new Date();
    for (const feed of [me.listLabelChanges, me.listTaskChanges, me.listTaskSeriesChanges]) {
      await expect(feed(ago(now, 30 * DAY), now)).resolves.toMatchObject({ deleted: [] });
      await expect(feed(ago(now, 30 * DAY + 1), now)).rejects.toThrow(CursorTooOldError);
    }
    await expect(me.listExerciseChanges(ago(now, 400 * DAY), now)).resolves.toBeDefined();
    await expect(me.listWorkoutChanges(ago(now, 400 * DAY), now)).resolves.toBeDefined();
  });

  it("refuses every feed's older cursor after delete all data, only for that user", async () => {
    const since = await mark();
    await me.deleteAllData();
    const feeds = (api: Services) => [
      api.listLabelChanges,
      api.listTaskChanges,
      api.listTaskSeriesChanges,
      api.listExerciseChanges,
      api.listWorkoutChanges,
    ];
    for (const feed of feeds(me)) await expect(feed(since)).rejects.toThrow(CursorTooOldError);
    for (const feed of feeds(other)) await expect(feed(since)).resolves.toBeDefined();
    const fresh = await mark();
    for (const feed of feeds(me)) await expect(feed(fresh)).resolves.toBeDefined();
  });

  it("refuses every cursor without a settings row, which would hold the reset marker", async () => {
    const id = await createTestUser(db, "No settings");
    const api = services({ db, userId: id, source: "ui" });
    await api.createTask(makeTask({ title: "Gone" }));
    const since = await mark();
    await api.deleteAllData();
    const feeds = [
      api.listLabelChanges,
      api.listTaskChanges,
      api.listTaskSeriesChanges,
      api.listExerciseChanges,
      api.listWorkoutChanges,
    ];
    for (const feed of feeds) await expect(feed(since)).rejects.toThrow(CursorTooOldError);

    await api.updateSettings({ timeZone: runtimeZone });
    const fresh = await mark();
    for (const feed of feeds) await expect(feed(fresh)).resolves.toBeDefined();
  });
});

describe("paging (#315)", () => {
  // Relative, because a label cursor may be at most 30 days old (#412).
  const HOUR_AGO = new Date(Date.now() - 3_600_000).toISOString().slice(0, 19);
  const SINCE = new Date(Date.now() - 2 * 3_600_000).toISOString();

  /** 1,200 labels written by one statement: the same `updated_at`, with microseconds. */
  async function importLabels(count: number, at = `${HOUR_AGO}.123456Z`) {
    await db.execute(sql`
      insert into labels (id, user_id, name, color, created_at, updated_at)
      select gen_random_uuid(), ${userId}, 'Label ' || g, ${RED}, ${at}::timestamptz, ${at}::timestamptz
      from generate_series(1, ${count}) g`);
  }

  it("hands out every row exactly once over three pages when 1,200 share one timestamp", async () => {
    await importLabels(1200);
    await db.execute(
      sql`update labels set deleted_at = updated_at where user_id = ${userId} and name in ('Label 7', 'Label 700')`,
    );
    const seen: string[] = [];
    const deletedSeen: string[] = [];
    let after: string | undefined;
    let pages = 0;
    for (;;) {
      const page = await me.listLabelChanges(SINCE, new Date(), { after });
      pages++;
      seen.push(...page.items.map((l) => l.id));
      deletedSeen.push(...page.deleted.map((d) => d.id));
      if (!page.hasMore) {
        expect(page.next).toBeNull();
        break;
      }
      expect(page.items.length + page.deleted.length).toBe(500);
      after = page.next ?? undefined;
      expect(pages).toBeLessThan(5); // never loops
    }
    expect(pages).toBe(3);
    expect(deletedSeen).toHaveLength(2);
    expect(new Set([...seen, ...deletedSeen]).size).toBe(1200);
    expect(seen).toHaveLength(1198);
  });

  it("pages with a small limit and keeps updated_at order", async () => {
    await importLabels(3, `${HOUR_AGO}.000001Z`);
    const first = await me.listLabelChanges(SINCE, new Date(), { limit: "2" });
    expect(first).toMatchObject({ hasMore: true });
    expect(first.items).toHaveLength(2);
    const second = await me.listLabelChanges(SINCE, new Date(), {
      limit: "2",
      after: first.next ?? undefined,
    });
    expect(second).toMatchObject({ hasMore: false, next: null });
    expect(second.items).toHaveLength(1);
    expect(ids([...first.items, ...second.items])).toHaveLength(3);
  });

  it("refuses a bad limit or a made-up after with a 422 on its path", async () => {
    for (const limit of ["0", "1001", "abc", "1.5"]) {
      const error = await me
        .listLabelChanges(SINCE, new Date(), { limit })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues[0].path).toBe("limit");
    }
    const tampered = Buffer.from(JSON.stringify({ t: "yesterday", id: "x" })).toString("base64url");
    for (const after of ["nope", tampered]) {
      const error = await me
        .listLabelChanges(SINCE, new Date(), { after })
        .catch((e: unknown) => e);
      expect((error as ValidationError).issues[0].path).toBe("after");
    }
  });

  it("pages the completed workouts and still reports a deleted one (status filter)", async () => {
    const since = await mark();
    const done = [];
    for (let i = 0; i < 3; i++) {
      const workout = await me.createWorkout(newWorkout({ date: `2026-12-0${i + 1}` }));
      done.push(await me.completeWorkout(workout.id));
      await tick();
    }
    await me.createWorkout(newWorkout({ date: "2026-12-09" })); // a draft, filtered out
    await me.deleteWorkout(done[1].id);
    const items: string[] = [];
    const deleted: string[] = [];
    let after: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = await me.listWorkoutChanges(
        since,
        new Date(),
        { status: "completed" },
        {
          limit: "1",
          after,
        },
      );
      items.push(...result.items.map((w) => w.id));
      deleted.push(...result.deleted.map((d) => d.id));
      if (!result.hasMore) break;
      after = result.next ?? undefined;
    }
    expect(items.sort()).toEqual([done[0].id, done[2].id].sort());
    expect(deleted).toEqual([done[1].id]);
  });
});
