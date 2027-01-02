import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import type { Task, TaskSeries } from "@/lib/types";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";

/**
 * The real series routes (#459) against PGlite, with a fake session — like the task route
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
vi.mock("@/server/api/dailyPurge", () => ({ schedulePurge: vi.fn() }));

const list = await import("@/app/api/v1/series/route");
const one = await import("@/app/api/v1/series/[id]/route");
const counts = await import("@/app/api/v1/series/[id]/occurrences/route");
const tasksRoute = await import("@/app/api/v1/tasks/route");

const BASE = "http://localhost/api/v1/series";
const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

/** A start in the past: occurrences are planned from today through the horizon. */
const START = new Date(Date.UTC(2026, 0, 1, 7)).toISOString();
const daily = { frequency: "daily", interval: 1 } as const;
const weekly = { frequency: "weekly", interval: 1, daysOfWeek: [1, 3, 5] } as const;

let close: () => Promise<void>;

function send(method: string, url: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const api = () => services({ db: state.db as Database, userId: state.userId!, source: "ui" });

const post = (body: unknown) => list.POST(send("POST", BASE, body), noParams);

async function createSeries(body: Record<string, unknown> = {}): Promise<TaskSeries> {
  const response = await post({ title: "Stretch", recurrence: daily, startDate: START, ...body });
  expect(response.status).toBe(201);
  return (await response.json()).data;
}

const patch = (id: string, body: unknown) =>
  one.PATCH(send("PATCH", `${BASE}/${id}`, body), withId(id));
const remove = (id: string, query = "") =>
  one.DELETE(new Request(`${BASE}/${id}${query}`, { method: "DELETE" }), withId(id));
const countOf = (id: string) => counts.GET(new Request(`${BASE}/${id}/occurrences`), withId(id));

/** Live occurrences of a series (and standalone tasks that used to be one). */
async function tasksOf(seriesId: string | null, ids?: string[]): Promise<Task[]> {
  const all = await api().getTasks();
  return ids ? all.filter((t) => ids.includes(t.id)) : all.filter((t) => t.seriesId === seriesId);
}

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
  await api().updateSettings({ timeZone: "Europe/Berlin" });
});

describe("auth (#459)", () => {
  it("answers 401 on every route without a session", async () => {
    state.userId = null;
    const id = crypto.randomUUID();
    const responses = await Promise.all([
      list.GET(new Request(BASE), noParams),
      post({ title: "x" }),
      one.GET(new Request(`${BASE}/${id}`), withId(id)),
      patch(id, { active: false }),
      remove(id, "?occurrences=keep"),
      countOf(id),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
  });
});

describe("cleared notes (#564)", () => {
  it("are stored as no notes on the series and its open tasks", async () => {
    const series = await createSeries({ notes: "Slowly" });
    expect((await tasksOf(series.id))[0].notes).toBe("Slowly");
    const response = await patch(series.id, { notes: "" });
    expect(response.status).toBe(200);
    expect((await response.json()).data).not.toHaveProperty("notes");
    const occurrences = await tasksOf(series.id);
    expect(occurrences.length).toBeGreaterThan(0);
    for (const task of occurrences) expect(task).not.toHaveProperty("notes");
  });
});

describe("POST /api/v1/series", () => {
  it("refuses notes over 10,000 characters on create and patch (#544)", async () => {
    const issues = await issuesOf(
      await post({ title: "x", recurrence: daily, startDate: START, notes: "x".repeat(10_001) }),
    );
    expect(issues[0].path).toBe("notes");
    const series = await createSeries({ notes: "x".repeat(10_000) });
    expect((await issuesOf(await patch(series.id, { notes: "x".repeat(10_001) })))[0].path).toBe(
      "notes",
    );
  });

  it("creates a weekly series with the defaults (201 + Location); GET /tasks shows it", async () => {
    const response = await post({ title: "Gym", recurrence: weekly, startDate: START });
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(response.headers.get("Location")).toBe(`/api/v1/series/${data.id}`);
    expect(data).toMatchObject({
      title: "Gym",
      priority: "none",
      labelIds: [],
      subtaskTemplate: [],
      recurrence: weekly,
      allDay: false,
      active: true,
    });

    const tasks = await (
      await tasksRoute.GET(new Request("http://localhost/api/v1/tasks"), noParams)
    ).json();
    const occurrences = tasks.data.filter((t: Task) => t.seriesId === data.id);
    expect(occurrences.length).toBeGreaterThan(0);
    for (const task of occurrences) {
      expect([1, 3, 5]).toContain(new Date(task.dueDate).getUTCDay());
    }
  });

  it("copies labels and the subtask template into the occurrences", async () => {
    const work = await api().createLabel({ name: "work", color: LABEL_COLOR_HEXES[0] });
    const series = await createSeries({
      labelIds: [work.id],
      subtaskTemplate: [{ title: "Warm up" }],
      priority: "high",
    });
    const [first] = await tasksOf(series.id);
    expect(first).toMatchObject({ labelIds: [work.id], priority: "high" });
    expect(first.subtasks.map((s) => s.title)).toEqual(["Warm up"]);
  });

  it("answers 422 timeZone when no time zone is saved", async () => {
    state.userId = await createTestUser(state.db as Database, "No zone");
    const issues = await issuesOf(await post({ title: "x", recurrence: daily, startDate: START }));
    expect(issues[0].path).toBe("timeZone");
  });

  it("answers 403 for another user's label", async () => {
    const theirs = await api().createLabel({ name: "theirs", color: LABEL_COLOR_HEXES[0] });
    state.userId = await createTestUser(state.db as Database, "Other user");
    await api().updateSettings({ timeZone: "Europe/Berlin" });
    const response = await post({
      title: "x",
      recurrence: daily,
      startDate: START,
      labelIds: [theirs.id],
    });
    expect(response.status).toBe(403);
  });

  it("refuses bad bodies with the field path", async () => {
    const base = { title: "x", recurrence: daily, startDate: START };
    const cases: [unknown, string][] = [
      [{ title: "x", recurrence: daily }, "startDate"],
      [{ ...base, startDate: "2026-01-01T07:00:00" }, "startDate"],
      [
        { ...base, recurrence: { ...daily, endDate: "2026-02-01T00:00:00Z" } },
        "recurrence.endDate",
      ],
      [{ ...base, recurrence: { ...daily, interval: 100 } }, "recurrence.interval"],
      [{ ...base, recurrence: { ...daily, until: "2026-02-01" } }, "recurrence"],
      [{ ...base, recurrence: { ...weekly, daysOfWeek: [1, 1] } }, "recurrence.daysOfWeek"],
      [{ ...base, recurrence: { frequency: "weekly", interval: 1 } }, "recurrence.daysOfWeek"],
      [
        { ...base, subtaskTemplate: Array.from({ length: 51 }, () => ({ title: "s" })) },
        "subtaskTemplate",
      ],
      [{ ...base, labelIds: Array.from({ length: 51 }, () => crypto.randomUUID()) }, "labelIds"],
      [{ ...base, id: crypto.randomUUID() }, ""],
    ];
    for (const [body, path] of cases) {
      const issues = await issuesOf(await post(body));
      expect(
        issues.map((i) => i.path),
        JSON.stringify(body),
      ).toContain(path);
    }
  });

  it("accepts an endDate as a local day", async () => {
    const series = await createSeries({ recurrence: { ...daily, endDate: "2099-12-31" } });
    expect(series.recurrence.endDate).toBe("2099-12-31");
  });
});

describe("GET /api/v1/series", () => {
  it("lists live series oldest first, without meta", async () => {
    const a = await createSeries({ title: "a" });
    const b = await createSeries({ title: "b" });
    await remove(b.id, "?occurrences=keep");
    const body = await (await list.GET(new Request(BASE), noParams)).json();
    expect(body.data.map((s: TaskSeries) => s.id)).toEqual([a.id]);
    expect(body.meta).toBeUndefined();
  });

  it("returns the paged changes feed with a deleted series under deleted", async () => {
    const before = new Date(Date.now() - 60_000).toISOString();
    const a = await createSeries({ title: "a" });
    const b = await createSeries({ title: "b" });
    const gone = await createSeries({ title: "gone" });
    await remove(gone.id, "?occurrences=all");

    const since = encodeURIComponent(before);
    const first = await (
      await list.GET(new Request(`${BASE}?updatedSince=${since}&limit=2`), noParams)
    ).json();
    expect(first.meta.hasMore).toBe(true);
    const second = await (
      await list.GET(
        new Request(`${BASE}?updatedSince=${since}&limit=2&after=${first.meta.next}`),
        noParams,
      )
    ).json();
    expect(second.meta.hasMore).toBe(false);
    expect(second.meta.next).toBeUndefined();

    const items = [...first.data.items, ...second.data.items].map((s: TaskSeries) => s.id);
    const deleted = [...first.data.deleted, ...second.data.deleted].map((d) => d.id);
    expect(items.sort()).toEqual([a.id, b.id].sort());
    expect(deleted).toEqual([gone.id]);
  });

  it("refuses a bad, repeated or unknown query parameter with its path", async () => {
    const cases: [string, string][] = [
      ["?updatedSince=yesterday", "updatedSince"],
      ["?updatedSince=2026-11-27T10:00:00Z&updatedSince=2026-11-28T10:00:00Z", "updatedSince"],
      ["?limit=5", "limit"],
      ["?active=true", "active"],
    ];
    for (const [query, path] of cases) {
      const issues = await issuesOf(await list.GET(new Request(`${BASE}${query}`), noParams));
      expect(issues[0].path, query).toBe(path);
    }
  });
});

describe("GET / PATCH /api/v1/series/{id}", () => {
  it("reads a series and refuses an unknown query parameter", async () => {
    const series = await createSeries();
    const read = await one.GET(new Request(`${BASE}/${series.id}`), withId(series.id));
    expect((await read.json()).data).toEqual(series);
    const typo = await one.GET(new Request(`${BASE}/${series.id}?expand=1`), withId(series.id));
    expect((await issuesOf(typo))[0].path).toBe("expand");
  });

  it("answers 404 for another user's, an unknown and a malformed id", async () => {
    const series = await createSeries();
    state.userId = await createTestUser(state.db as Database, "Other user");
    await api().updateSettings({ timeZone: "Europe/Berlin" });
    for (const id of [series.id, crypto.randomUUID(), "not-a-uuid"]) {
      const responses = [
        await one.GET(new Request(`${BASE}/${id}`), withId(id)),
        await patch(id, { title: "mine" }),
        await patch(id, { active: false }),
        await remove(id, "?occurrences=all"),
        await countOf(id),
      ];
      expect(
        responses.map((r) => r.status),
        id,
      ).toEqual([404, 404, 404, 404, 404]);
    }
  });

  it("pause leaves the occurrences as they are; resume tops up", async () => {
    const series = await createSeries();
    const before = await tasksOf(series.id);
    expect(before.length).toBeGreaterThan(0);

    const paused = await patch(series.id, { active: false });
    expect(paused.status).toBe(200);
    expect((await paused.json()).data.active).toBe(false);
    expect(await tasksOf(series.id)).toEqual(before);

    const idle = await createSeries({ active: false });
    expect(await tasksOf(idle.id)).toEqual([]);
    const resumed = await patch(idle.id, { active: true });
    expect((await resumed.json()).data.active).toBe(true);
    expect((await tasksOf(idle.id)).length).toBeGreaterThan(0);
  });

  it("an edit regenerates the upcoming open occurrences in place", async () => {
    const series = await createSeries();
    const before = await tasksOf(series.id);
    const response = await patch(series.id, { title: "Stretch longer", priority: "high" });
    expect(response.status).toBe(200);
    const after = await tasksOf(series.id);
    expect(after.map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort());
    expect(after.every((t) => t.title === "Stretch longer" && t.priority === "high")).toBe(true);
  });

  it("a body with active and another field takes the regenerate path", async () => {
    const series = await createSeries();
    const response = await patch(series.id, { active: false, title: "Paused and renamed" });
    expect((await response.json()).data).toMatchObject({
      active: false,
      title: "Paused and renamed",
    });
    const after = await tasksOf(series.id);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((t) => t.title === "Paused and renamed")).toBe(true);
  });

  it("refuses an empty body and server-owned fields", async () => {
    const series = await createSeries();
    expect((await issuesOf(await patch(series.id, {})))[0].path).toBe("");
    const owned = await issuesOf(await patch(series.id, { createdAt: START }));
    expect(owned[0].path).toBe("");
    const bad = await issuesOf(await patch(series.id, { recurrence: { ...daily, interval: 0 } }));
    expect(bad[0].path).toBe("recurrence.interval");
  });
});

describe("DELETE /api/v1/series/{id}", () => {
  /** A series with one occurrence done (history) and the rest open. */
  async function seriesWithHistory() {
    const series = await createSeries();
    const occurrences = await tasksOf(series.id);
    expect(occurrences.length).toBeGreaterThan(1);
    const done = occurrences[0];
    await api().updateTask(done.id, { status: "done" });
    return { series, ids: occurrences.map((t) => t.id), doneId: done.id };
  }

  it("needs ?occurrences= — missing, unknown or repeated is a 422", async () => {
    const series = await createSeries();
    expect((await issuesOf(await remove(series.id)))[0].path).toBe("occurrences");
    expect((await issuesOf(await remove(series.id, "?occurrences=none")))[0].path).toBe(
      "occurrences",
    );
    expect(
      (await issuesOf(await remove(series.id, "?occurrences=keep&occurrences=all")))[0].path,
    ).toBe("occurrences");
    expect((await issuesOf(await remove(series.id, "?mode=keep")))[0].path).toBe("mode");
    expect((await one.GET(new Request(`${BASE}/${series.id}`), withId(series.id))).status).toBe(
      200,
    );
  });

  it("keep turns every occurrence into a standalone task", async () => {
    const { series, ids } = await seriesWithHistory();
    expect((await remove(series.id, "?occurrences=keep")).status).toBe(204);
    const kept = await tasksOf(null, ids);
    expect(kept).toHaveLength(ids.length);
    expect(kept.every((t) => t.seriesId === null)).toBe(true);
    expect((await one.GET(new Request(`${BASE}/${series.id}`), withId(series.id))).status).toBe(
      404,
    );
  });

  it("upcoming deletes the open occurrences and keeps the history", async () => {
    const { series, ids, doneId } = await seriesWithHistory();
    expect((await remove(series.id, "?occurrences=upcoming")).status).toBe(204);
    const left = await tasksOf(null, ids);
    expect(left.map((t) => t.id)).toEqual([doneId]);
    expect(left[0].seriesId).toBeNull();
  });

  it("all deletes every occurrence, history included", async () => {
    const { series, ids } = await seriesWithHistory();
    expect((await remove(series.id, "?occurrences=all")).status).toBe(204);
    expect(await tasksOf(null, ids)).toEqual([]);
  });
});

describe("GET /api/v1/series/{id}/occurrences", () => {
  it("counts the upcoming open and all live occurrences", async () => {
    const series = await createSeries();
    const occurrences = await tasksOf(series.id);
    await api().updateTask(occurrences[0].id, { status: "done" });
    const response = await countOf(series.id);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      upcoming: occurrences.length - 1,
      total: occurrences.length,
    });
  });

  it("refuses an unknown query parameter", async () => {
    const series = await createSeries();
    const response = await counts.GET(
      new Request(`${BASE}/${series.id}/occurrences?mode=all`),
      withId(series.id),
    );
    expect((await issuesOf(response))[0].path).toBe("mode");
  });
});

describe("text length (#656)", () => {
  const title = (length: number) => "x".repeat(length);

  it("saves titles and subtasks of 500 characters on create and patch", async () => {
    const body = { title: title(500), subtaskTemplate: [{ title: title(500) }] };
    const series = await createSeries(body);
    expect(series).toMatchObject(body);
    expect((await patch(series.id, body)).status).toBe(200);
  });

  it.each([
    ["title", { title: title(501) }],
    ["subtaskTemplate.0.title", { subtaskTemplate: [{ title: title(501) }] }],
  ])("refuses a longer %s on create and patch and saves nothing", async (path, extra) => {
    const series = await createSeries();
    const expected = [{ path, message: "At most 500 characters" }];
    const body = { title: "Too much", recurrence: daily, startDate: START, ...extra };
    expect(await issuesOf(await post(body))).toEqual(expected);
    expect(await issuesOf(await patch(series.id, extra))).toEqual(expected);
    expect(await api().listTaskSeries()).toMatchObject([{ title: "Stretch", subtaskTemplate: [] }]);
  });
});

describe("control characters (#665)", () => {
  const message = "Control characters aren't allowed, except tab and line breaks";

  it.each([
    ["title", { title: "a\u0001" }],
    ["subtaskTemplate.0.title", { subtaskTemplate: [{ title: "a\u0001" }] }],
    ["notes", { notes: "a\u0001" }],
  ])("refuses one in %s on create and patch and saves nothing", async (path, extra) => {
    const series = await createSeries();
    const body = { title: "Refused", recurrence: daily, startDate: START, ...extra };
    expect(await issuesOf(await post(body))).toEqual([{ path, message }]);
    expect(await issuesOf(await patch(series.id, extra))).toEqual([{ path, message }]);
    expect(await api().listTaskSeries()).toMatchObject([{ title: "Stretch", subtaskTemplate: [] }]);
  });

  it("copies a stored text with one into the occurrences", async () => {
    const texts = { title: "a\u0001b", notes: "c\u0002d" };
    const { id } = await createSeries();
    await api().updateTaskSeriesAndRegenerate(id, {
      ...texts,
      subtaskTemplate: [{ title: "e\u0003f" }],
    });
    const occurrences = (await api().getTasks()).filter((task) => task.status === "open");
    expect(occurrences.length).toBeGreaterThan(0);
    for (const task of occurrences) {
      expect(task).toMatchObject({ ...texts, subtasks: [{ title: "e\u0003f" }] });
    }
  });
});
