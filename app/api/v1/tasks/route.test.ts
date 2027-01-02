import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { ACCOUNT_MAX } from "@/lib/constants/limits";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import { isBacklogTask, sortBacklogTasks } from "@/lib/domain/backlog";
import type { Task } from "@/lib/types";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { MAX_FULL_READS, MAX_WAITING_FULL_READS, readSlot } from "@/server/api/readSlot";
import { createTestDb, createTestUser } from "@/server/test/db";
import { holdReads, isWaiting } from "@/server/test/readSlots";

/**
 * The real task routes (#458) against PGlite, with a fake session — like the label route
 * test. One file for the three route modules, so they share one database.
 */
const state = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null }));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  const { services } = await import("@/server/services");
  const { errorResponse } = await import("@/server/auth/requireUser");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.userId
          ? { ok: true, userId: state.userId, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});
const schedulePurge = vi.hoisted(() => vi.fn());
vi.mock("@/server/api/dailyPurge", () => ({ schedulePurge }));

const list = await import("@/app/api/v1/tasks/route");
const one = await import("@/app/api/v1/tasks/[id]/route");
const reorder = await import("@/app/api/v1/tasks/[id]/reorder/route");
const restore = await import("@/app/api/v1/tasks/[id]/restore/route");

const BASE = "http://localhost/api/v1/tasks";
const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

let close: () => Promise<void>;

function send(method: string, url: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Fills the account up to `left` free places (#657). */
const fillTasks = (left: number) =>
  (state.db as Database).execute(sql`
    insert into tasks (id, user_id, title) select gen_random_uuid(), ${state.userId}, 'x'
    from generate_series(1, ${ACCOUNT_MAX.tasks - left}::int)`);

const api = () => services({ db: state.db as Database, userId: state.userId!, source: "ui" });

async function post(body: unknown) {
  return list.POST(send("POST", BASE, body), noParams);
}

async function createTask(body: unknown = { title: "Task" }): Promise<Task> {
  const response = await post(body);
  expect(response.status).toBe(201);
  return (await response.json()).data;
}

const patch = (id: string, body: unknown) =>
  one.PATCH(send("PATCH", `${BASE}/${id}`, body), withId(id));
const move = (id: string, body: unknown) =>
  reorder.POST(send("POST", `${BASE}/${id}/reorder`, body), withId(id));
const remove = (id: string) =>
  one.DELETE(new Request(`${BASE}/${id}`, { method: "DELETE" }), withId(id));
const undelete = (id: string) => restore.POST(send("POST", `${BASE}/${id}/restore`), withId(id));

async function issuesOf(response: Response) {
  expect(response.status).toBe(422);
  const { error } = await response.json();
  expect(error.code).toBe("validation");
  return error.details.issues as { path: string; message: string }[];
}

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  close = test.close;
});
afterAll(() => close());
beforeEach(async () => {
  state.userId = await createTestUser(state.db as Database);
  // The feeds need a settings row (#412); a real user gets it right after sign-in.
  await services({ db: state.db as Database, userId: state.userId, source: "ui" }).updateSettings({
    timeZone: "Europe/Berlin",
  });
});

describe("auth (#458)", () => {
  it("answers 401 on every route without a session", async () => {
    state.userId = null;
    const id = crypto.randomUUID();
    const responses = await Promise.all([
      list.GET(new Request(BASE), noParams),
      post({ title: "x" }),
      one.GET(new Request(`${BASE}/${id}`), withId(id)),
      patch(id, {}),
      remove(id),
      move(id, { prevId: null, nextId: null }),
      undelete(id),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
  });
});

describe("POST /api/v1/tasks", () => {
  it("creates a task from only a title, with the defaults (201 + Location)", async () => {
    const response = await post({ title: "Call mom" });
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(response.headers.get("Location")).toBe(`/api/v1/tasks/${data.id}`);
    expect(data).toMatchObject({
      title: "Call mom",
      status: "open",
      priority: "none",
      dueDate: null,
      allDay: false,
      labelIds: [],
      subtasks: [],
      seriesId: null,
      completedAt: null,
    });
  });

  it("takes labels, subtasks without ids and a due date", async () => {
    const work = await api().createLabel({ name: "work", color: LABEL_COLOR_HEXES[0] });
    const task = await createTask({
      title: "Write CV",
      notes: "**bold**",
      priority: "high",
      dueDate: "2026-12-02T09:00:00+01:00",
      labelIds: [work.id],
      subtasks: [{ title: "Draft" }, { title: "Proofread", done: true }],
    });
    expect(task.labelIds).toEqual([work.id]);
    expect(task.subtasks.map(({ title, done }) => ({ title, done }))).toEqual([
      { title: "Draft", done: false },
      { title: "Proofread", done: true },
    ]);
    expect(task.subtasks.every((s) => s.id.length > 0)).toBe(true);
    expect(Date.parse(task.dueDate!)).toBe(Date.parse("2026-12-02T08:00:00Z"));
  });

  it("takes 500 subtasks, refuses more subtasks or labels on create and patch (#651)", async () => {
    const subtasks = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `S${i}` }));
    const created = await createTask({ title: "Full", subtasks: subtasks(500) });
    expect(created.subtasks).toHaveLength(500);
    for (const extra of [
      { subtasks: subtasks(501) },
      { labelIds: Array<string>(201).fill("l") },
      // One problem for the list, not several for each of its items.
      { subtasks: Array(600).fill({}) },
    ]) {
      for (const response of [
        await post({ title: "Too much", ...extra }),
        await patch(created.id, extra),
      ]) {
        expect(response.status).toBe(422);
        expect((await response.json()).error.details.issues).toHaveLength(1);
      }
    }
    expect((await api().getTasks()).map((task) => [task.title, task.subtasks.length])).toEqual([
      ["Full", 500],
    ]);
  });

  it("still shows and exports a stored task above the limit (#651)", async () => {
    const subtasks = Array.from({ length: 501 }, (_, i) => ({
      id: crypto.randomUUID(),
      title: `S${i}`,
      done: false,
    }));
    const { id } = await createTask();
    await api().updateTask(id, { subtasks });
    const response = await list.GET(send("GET", BASE), noParams);
    expect((await response.json()).data[0].subtasks).toHaveLength(501);
    expect((await api().exportAll()).tasks[0].subtasks).toHaveLength(501);
  });

  it("answers 403 for another user's label", async () => {
    const theirs = await api().createLabel({ name: "theirs", color: LABEL_COLOR_HEXES[0] });
    state.userId = await createTestUser(state.db as Database, "Other user");
    const response = await post({ title: "x", labelIds: [theirs.id] });
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden");
  });

  it("refuses fields the server owns, an empty title and a due date without a zone", async () => {
    for (const field of ["seriesId", "status", "completedAt", "sortOrder", "id", "source"]) {
      const response = await post({ title: "x", [field]: null });
      expect(response.status, field).toBe(422);
    }
    expect((await issuesOf(await post({ title: "" })))[0].path).toBe("title");
    expect(
      (await issuesOf(await post({ title: "x", dueDate: "2026-12-02T09:00:00" })))[0].path,
    ).toBe("dueDate");
    expect((await issuesOf(await post({ title: "x", subtasks: [{ title: "" }] })))[0].path).toBe(
      "subtasks.0.title",
    );
  });
  it("takes notes up to 10,000 characters, refuses longer ones on create and patch (#544)", async () => {
    const task = await createTask({ title: "Essay", notes: "x".repeat(10_000) });
    expect(task.notes).toHaveLength(10_000);
    expect(await issuesOf(await post({ title: "x", notes: "x".repeat(10_001) }))).toEqual([
      { path: "notes", message: "At most 10000 characters" },
    ]);
    expect((await issuesOf(await patch(task.id, { notes: "x".repeat(10_001) })))[0].path).toBe(
      "notes",
    );
  });
});

describe("cleared notes (#564)", () => {
  it("are stored as no notes, on create and patch", async () => {
    expect(await createTask({ title: "Empty", notes: "" })).not.toHaveProperty("notes");
    const task = await createTask({ title: "Essay", notes: "Draft" });
    const response = await patch(task.id, { notes: "" });
    expect(response.status).toBe(200);
    expect((await response.json()).data).not.toHaveProperty("notes");
  });
});

describe("GET /api/v1/tasks", () => {
  it("lists the user's live tasks, without meta", async () => {
    const a = await createTask({ title: "a" });
    const b = await createTask({ title: "b" });
    await remove(b.id);
    const body = await (await list.GET(new Request(BASE), noParams)).json();
    expect(body.data.map((t: Task) => t.id)).toEqual([a.id]);
    expect(body.meta).toBeUndefined();
  });

  it("returns the changes feed with ?updatedSince=, a deleted task under deleted", async () => {
    const before = new Date(Date.now() - 60_000).toISOString();
    const kept = await createTask({ title: "kept" });
    const gone = await createTask({ title: "gone" });
    await remove(gone.id);

    const started = Date.now();
    const response = await list.GET(
      new Request(`${BASE}?updatedSince=${encodeURIComponent(before)}`),
      noParams,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.items.map((t: Task) => t.id)).toEqual([kept.id]);
    expect(body.data.deleted).toEqual([{ id: gone.id, deletedAt: expect.any(String) }]);
    const cursor = Date.parse(body.meta.cursor);
    expect(cursor).toBeLessThanOrEqual(started);
    expect(cursor).toBeGreaterThan(started - 10_000);
  });

  it("schedules the daily purge (#412), a write doesn't", async () => {
    schedulePurge.mockClear();
    await createTask();
    expect(schedulePurge).not.toHaveBeenCalled();
    await list.GET(new Request(BASE), noParams);
    expect(schedulePurge).toHaveBeenCalledExactlyOnceWith(state.db);
  });

  it("answers 410 cursor_too_old for a cursor older than 30 days (#412)", async () => {
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const response = await list.GET(new Request(`${BASE}?updatedSince=${old}`), noParams);
    expect(response.status).toBe(410);
    expect((await response.json()).error.code).toBe("cursor_too_old");
  });

  it("refuses a bad, repeated or unknown query parameter with its path", async () => {
    const cases: [string, string][] = [
      ["?updatedSince=yesterday", "updatedSince"],
      ["?updatedSince=2026-11-27T10:00:00Z&updatedSince=2026-11-28T10:00:00Z", "updatedSince"],
      ["?status=open", "status"],
    ];
    for (const [query, path] of cases) {
      const issues = await issuesOf(await list.GET(new Request(`${BASE}${query}`), noParams));
      expect(issues[0].path, query).toBe(path);
    }
  });
});

describe("GET / PATCH / DELETE /api/v1/tasks/{id}", () => {
  it("reads a task and refuses an unknown query parameter", async () => {
    const task = await createTask();
    const read = await one.GET(new Request(`${BASE}/${task.id}`), withId(task.id));
    expect((await read.json()).data).toEqual(task);
    const typo = await one.GET(new Request(`${BASE}/${task.id}?expand=1`), withId(task.id));
    expect((await issuesOf(typo))[0].path).toBe("expand");
  });

  it("status done sets completedAt, open clears it", async () => {
    const task = await createTask({ title: "Call mom" });
    const done = await patch(task.id, { status: "done" });
    expect(done.status).toBe(200);
    const { data } = await done.json();
    expect(data.status).toBe("done");
    expect(Date.parse(data.completedAt)).not.toBeNaN();

    const reopened = (await (await patch(task.id, { status: "open" })).json()).data;
    expect(reopened.completedAt).toBeNull();
  });

  it("replaces subtasks, keeping sent ids and giving new ones fresh ids", async () => {
    const task = await createTask({ title: "x", subtasks: [{ title: "keep" }, { title: "drop" }] });
    const [keep] = task.subtasks;
    const { data } = await (
      await patch(task.id, {
        subtasks: [{ id: keep.id, title: "keep", done: true }, { title: "new" }],
      })
    ).json();
    expect(data.subtasks).toEqual([
      { id: keep.id, title: "keep", done: true },
      { id: expect.any(String), title: "new", done: false },
    ]);
    expect(data.subtasks[1].id).not.toBe(task.subtasks[1].id);
  });

  it("refuses completedAt and seriesId in the body", async () => {
    const task = await createTask();
    for (const body of [{ completedAt: "2026-12-01T10:00:00Z" }, { seriesId: null }]) {
      expect((await patch(task.id, body)).status, JSON.stringify(body)).toBe(422);
    }
  });

  it("answers 403 for another user's label in a patch", async () => {
    const task = await createTask();
    const me = state.userId!;
    state.userId = await createTestUser(state.db as Database, "Other user");
    const theirs = await api().createLabel({ name: "theirs", color: LABEL_COLOR_HEXES[0] });
    state.userId = me;
    expect((await patch(task.id, { labelIds: [theirs.id] })).status).toBe(403);
  });

  it("deletes a task (204), then answers 404", async () => {
    const task = await createTask();
    const response = await remove(task.id);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect((await one.GET(new Request(`${BASE}/${task.id}`), withId(task.id))).status).toBe(404);
    expect((await remove(task.id)).status).toBe(404);
  });

  it("answers 404 for another user's task and for a malformed id", async () => {
    const foreign = await createTask();
    state.userId = await createTestUser(state.db as Database, "Other user");
    for (const id of [foreign.id, "not-a-uuid"]) {
      expect((await one.GET(new Request(`${BASE}/${id}`), withId(id))).status, id).toBe(404);
      expect((await patch(id, { title: "mine" })).status, id).toBe(404);
      expect((await remove(id)).status, id).toBe(404);
      expect((await move(id, { prevId: null, nextId: null })).status, id).toBe(404);
      expect((await undelete(id)).status, id).toBe(404);
    }
  });
});

describe("POST /api/v1/tasks/{id}/reorder", () => {
  async function backlogOrder(): Promise<string[]> {
    const tasks = await api().getTasks();
    return sortBacklogTasks(tasks.filter(isBacklogTask)).map((t) => t.title);
  }

  it("moves a Backlog task between two neighbours (204)", async () => {
    const a = await createTask({ title: "a" });
    const b = await createTask({ title: "b" });
    const c = await createTask({ title: "c" });
    expect(await backlogOrder()).toEqual(["a", "b", "c"]);

    const response = await move(c.id, { prevId: a.id, nextId: b.id });
    expect(response.status).toBe(204);
    expect(await backlogOrder()).toEqual(["a", "c", "b"]);
    expect((await move(a.id, { prevId: b.id, nextId: null })).status).toBe(204);
    expect(await backlogOrder()).toEqual(["c", "b", "a"]);
  });

  it("answers 422 for a stale neighbour and for a task outside the Backlog", async () => {
    const a = await createTask({ title: "a" });
    const b = await createTask({ title: "b" });
    await remove(b.id);
    expect((await issuesOf(await move(a.id, { prevId: b.id, nextId: null })))[0].path).toBe("id");

    const planned = await createTask({ title: "planned", dueDate: "2026-12-02T08:00:00Z" });
    expect((await move(planned.id, { prevId: null, nextId: a.id })).status).toBe(422);
  });

  it("needs both neighbours in the body", async () => {
    const a = await createTask();
    expect((await issuesOf(await move(a.id, { prevId: null })))[0].path).toBe("nextId");
  });
});

describe("POST /api/v1/tasks/{id}/restore (#550)", () => {
  it("brings a deleted task back with the same id, status, labels, subtasks and order", async () => {
    const label = await api().createLabel({ name: "home", color: LABEL_COLOR_HEXES[0] });
    const a = await createTask({ title: "a" });
    const task = await createTask({
      title: "b",
      labelIds: [label.id],
      subtasks: [{ title: "step", done: true }],
    });
    await move(task.id, { prevId: null, nextId: a.id });
    const before = (await api().getTask(task.id))!;
    await remove(task.id);

    const response = await undelete(task.id);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toEqual({ ...before, updatedAt: data.updatedAt });
    expect(Date.parse(data.updatedAt)).toBeGreaterThanOrEqual(Date.parse(before.updatedAt));
    expect((await api().getTasks()).map((t) => t.id)).toContain(task.id);
  });

  it("answers 404 for a task that isn't deleted, or a second time", async () => {
    const task = await createTask();
    expect((await undelete(task.id)).status).toBe(404);
    await remove(task.id);
    expect((await undelete(task.id)).status).toBe(200);
    expect((await undelete(task.id)).status).toBe(404);
  });

  it("answers 404 for another user's deleted task", async () => {
    const task = await createTask();
    await remove(task.id);
    state.userId = await createTestUser(state.db as Database, "Other user");
    expect((await undelete(task.id)).status).toBe(404);
  });

  it("answers 404 for a deleted series occurrence — those come back through their series", async () => {
    await api().updateSettings({ timeZone: "Europe/Berlin" });
    const series = await api().createTaskSeries({
      title: "Stretch",
      priority: "none",
      labelIds: [],
      subtaskTemplate: [],
      recurrence: { frequency: "daily", interval: 1 },
      startDate: new Date().toISOString(),
      allDay: false,
      active: true,
    });
    const occurrence = (await api().getTasks()).find((t) => t.seriesId === series.id)!;
    expect((await remove(occurrence.id)).status).toBe(204);
    expect((await undelete(occurrence.id)).status).toBe(404);
  });

  it("refuses a query parameter", async () => {
    const task = await createTask();
    await remove(task.id);
    const url = `${BASE}/${task.id}/restore?x=1`;
    expect((await restore.POST(send("POST", url), withId(task.id))).status).toBe(422);
  });
});

describe("text length (#656)", () => {
  const title = (length: number) => "x".repeat(length);

  it("saves titles and subtasks of 500 characters on create and patch", async () => {
    const body = { title: title(500), subtasks: [{ title: title(500) }] };
    const created = await createTask(body);
    expect(created).toMatchObject(body);
    expect((await patch(created.id, body)).status).toBe(200);
  });

  it.each([
    ["title", { title: title(501) }],
    ["subtasks.0.title", { subtasks: [{ title: title(501) }] }],
  ])("refuses a longer %s on create and patch and saves nothing", async (path, extra) => {
    const { id } = await createTask({ title: "Before" });
    const expected = [{ path, message: "At most 500 characters" }];
    expect(await issuesOf(await post({ title: "Too much", ...extra }))).toEqual(expected);
    expect(await issuesOf(await patch(id, extra))).toEqual(expected);
    expect(await api().getTasks()).toMatchObject([{ title: "Before", subtasks: [] }]);
  });

  it("shows, exports, moves, completes and deletes a stored longer title", async () => {
    const { id } = await createTask();
    const other = await createTask({ title: "Other" });
    await api().updateTask(id, {
      title: title(501),
      subtasks: [{ id: crypto.randomUUID(), title: title(501), done: false }],
    });
    const { data } = await (await list.GET(send("GET", BASE), noParams)).json();
    const shown = data.find((task: Task) => task.id === id);
    expect([shown.title.length, shown.subtasks[0].title.length]).toEqual([501, 501]);
    expect((await api().exportAll()).tasks.some((task) => task.title.length === 501)).toBe(true);

    expect((await move(id, { prevId: other.id, nextId: null })).status).toBe(204);
    expect((await patch(id, { dueDate: "2027-01-05T08:00:00Z" })).status).toBe(200);
    expect((await patch(id, { status: "done" })).status).toBe(200);
    expect((await remove(id)).status).toBe(204);
    expect((await undelete(id)).status).toBe(200);
  });
});

describe("a full account (#657)", () => {
  it("answers 409 for a new, a longer and a restored task and names the limit", async () => {
    const deleted = await createTask();
    await remove(deleted.id);
    await fillTasks(1);
    const last = await createTask();
    for (const refused of [await post({ title: "One more" }), await undelete(deleted.id)]) {
      expect(refused.status).toBe(409);
      const { error } = await refused.json();
      expect([error.code, error.message]).toEqual([
        "conflict",
        "Your account is full: at most 5,000 tasks. Delete something to make room.",
      ]);
    }
    expect((await patch(last.id, { status: "done" })).status).toBe(200);
    expect((await patch(last.id, { title: "A longer title" })).status).toBe(200); // text is free
  });
});

describe("complete reads in turn (#658)", () => {
  const getAll = (query = "") => list.GET(new Request(`${BASE}${query}`), noParams);

  it("waits while another complete read is running, then gets its data", async () => {
    await createTask({ title: "Mine" });
    const others = holdReads(MAX_FULL_READS);
    const read = getAll();
    expect(await isWaiting(read)).toBe(true);
    await others.release();
    const response = await read;
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject([{ title: "Mine" }]);
    expect(readSlot.size()).toBe(0);
  });

  it("answers 429 with Retry-After when too many are waiting", async () => {
    const others = holdReads(MAX_FULL_READS + MAX_WAITING_FULL_READS);
    const response = await getAll();
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await response.json()).error.code).toBe("rate_limited");
    await others.release();
    expect((await getAll()).status).toBe(200);
  });

  it("starts the next one after a failed read", async () => {
    const userId = state.userId;
    state.userId = "not-a-user-id"; // the query fails
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await Promise.all([getAll(), getAll()]);
    expect(failed.map((response) => response.status)).toEqual([500, 500]);
    log.mockRestore();
    state.userId = userId;
    expect(readSlot.size()).toBe(0);
    expect((await getAll()).status).toBe(200);
  });

  it("doesn't hold up the changes feed, other requests or a wrong query", async () => {
    const task = await createTask();
    const others = holdReads(MAX_FULL_READS + MAX_WAITING_FULL_READS);
    const since = new Date(Date.now() - 60_000).toISOString();
    expect((await getAll(`?updatedSince=${since}`)).status).toBe(200);
    expect((await one.GET(new Request(`${BASE}/${task.id}`), withId(task.id))).status).toBe(200);
    expect((await post({ title: "New" })).status).toBe(201);
    expect((await getAll("?since=1")).status).toBe(422);
    await others.release();
  });
});

describe("control characters (#665)", () => {
  const message = "Control characters aren't allowed, except tab and line breaks";

  it.each([
    ["title", { title: "a\u0001" }],
    ["subtasks.0.title", { subtasks: [{ title: "\u001fa" }] }],
    ["notes", { notes: "a\u0007b" }],
  ])("refuses one in %s on create and patch and saves nothing", async (path, extra) => {
    const { id } = await createTask({ title: "Before" });
    expect(await issuesOf(await post({ title: "Refused", ...extra }))).toEqual([{ path, message }]);
    expect(await issuesOf(await patch(id, extra))).toEqual([{ path, message }]);
    expect(await api().getTasks()).toMatchObject([{ title: "Before", subtasks: [] }]);
  });

  it("keeps tabs and line breaks", async () => {
    const body = { title: "a\tb", notes: "one\r\n\ttwo\nthree" };
    const created = await createTask(body);
    expect(created).toMatchObject(body);
    const edited = { ...body, subtasks: [{ title: "a\n" }] };
    expect((await patch(created.id, edited)).status).toBe(200);
  });

  it("shows, exports, completes and restores a stored text with one", async () => {
    const stored = { title: "a\u0001b", notes: "c\u0002d" };
    const { id } = await createTask();
    await api().updateTask(id, {
      ...stored,
      subtasks: [{ id: crypto.randomUUID(), title: "e\u0003f", done: false }],
    });
    const shown = { ...stored, subtasks: [{ title: "e\u0003f" }] };
    const { data } = await (await list.GET(send("GET", BASE), noParams)).json();
    expect(data).toMatchObject([shown]);
    expect((await api().exportAll()).tasks).toMatchObject([shown]);
    expect((await patch(id, { status: "done" })).status).toBe(200);
    expect((await remove(id)).status).toBe(204);
    expect((await undelete(id)).status).toBe(200);
    expect(await api().getTask(id)).toMatchObject(shown);
  });
});
