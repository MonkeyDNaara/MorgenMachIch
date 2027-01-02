import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKeyScope } from "@/lib/types/apiKeys";
import { NOTES_PER_DAY_MAX, type DashboardEntry } from "@/lib/types/dashboard";
import { dashboardEntries, tasks } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services, type Services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSeries, newTask } from "@/server/test/fixtures";

/**
 * The dashboard routes (#426) against PGlite, with a fake owner id, a fake session and a fake key
 * whose name and scopes a test chooses. One file for all route modules, so they share one database.
 */
const SECRET = `mmi_${"a".repeat(43)}`;
const state = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  ownerId: null as string | null,
  keyName: "manager-agent",
  scopes: [] as string[],
}));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  const { services } = await import("@/server/services");
  const { errorResponse } = await import("@/server/auth/requireUser");
  const { createRateLimiter } = await import("@/server/auth/rateLimit");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.userId
          ? { ok: true, userId: state.userId, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      keys: {
        authenticate: async () => ({
          keyId: "key-1",
          name: state.keyName,
          userId: state.userId as string,
          scopes: state.scopes as ApiKeyScope[],
          source: "claude",
        }),
        limiter: createRateLimiter({ limit: 10_000, windowMs: 60_000 }),
      },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const range = await import("@/app/api/v1/dashboard/route");
const review = await import("@/app/api/v1/dashboard/[date]/review/route");
const learning = await import("@/app/api/v1/dashboard/[date]/learning/route");
const suggestions = await import("@/app/api/v1/dashboard/suggestions/route");
const waiting = await import("@/app/api/v1/dashboard/waiting/route");
const entries = await import("@/app/api/v1/dashboard/entries/route");
const entry = await import("@/app/api/v1/dashboard/entries/[id]/route");
const decision = await import("@/app/api/v1/dashboard/entries/[id]/decision/route");
const unknown = await import("@/app/api/v1/[...path]/route");

let db: Database;
let close: () => Promise<void>;
let api: Services;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  state.db = db;
});
afterAll(() => close());
beforeEach(async () => {
  api = await signIn();
  state.keyName = "manager-agent";
  state.scopes = ["read", "dashboard:write"];
});

/** The signed-in user is also the owner, unless a test sets `state.ownerId` itself. */
function actAs(userId: string) {
  state.userId = userId;
  state.ownerId = userId;
}

async function signIn(): Promise<Services> {
  const userId = await createTestUser(db);
  actAs(userId);
  const user = services({ db, userId, source: "ui" });
  await user.updateSettings({ timeZone: "Europe/Berlin" });
  return user;
}

type Route = (request: Request, context: { params: Promise<never> }) => Promise<Response>;
type Via = "session" | "key";

async function call(
  route: unknown,
  method: string,
  { body, params = {}, query = "", via = "session" }: CallOptions = {},
) {
  const response = await (route as Route)(
    new Request(`http://localhost/api/v1/dashboard${query}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(via === "key" && { Authorization: `Bearer ${SECRET}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params as never) },
  );
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  return { status: response.status, data: json?.data, error: json?.error, response };
}
type CallOptions = { body?: unknown; params?: object; query?: string; via?: Via };

const suggest = (items: unknown[], via: Via = "key") =>
  call(suggestions.PUT, "PUT", { body: { items }, via });
const wait = (items: unknown[]) => call(waiting.PUT, "PUT", { body: { items }, via: "key" });
const decide = (id: string, choice: string, via: Via = "session") =>
  call(decision.POST, "POST", { body: { decision: choice }, params: { id }, via });
const read = async (from: string, to: string): Promise<DashboardEntry[]> =>
  (await call(range.GET, "GET", { query: `?from=${from}&to=${to}` })).data;

const create = (key: string, extra: object = {}) => ({
  key,
  title: `Task ${key}`,
  reason: "Next step of the plan",
  action: "create_task",
  ...extra,
});
const move = (key: string, taskId: string) => ({
  key,
  title: "Old task",
  reason: "In the backlog for weeks",
  action: "move_to_today",
  taskId,
});
const confirmDone = (key: string, taskId: string) => ({
  key,
  title: "Agent task",
  reason: "The agent is finished",
  action: "confirm_done",
  taskId,
});
const check = (key: string) => ({
  key,
  title: "Look at the menu",
  reason: "Open since the release",
  action: "confirm_check",
});

/** Moves a decision into the past. */
const decidedDaysAgo = (id: string, days: number) =>
  db
    .update(dashboardEntries)
    .set({ decidedAt: new Date(Date.now() - days * 86_400_000) })
    .where(eq(dashboardEntries.id, id));

const keysOf = (list: DashboardEntry[]) => list.map((item) => item.itemKey);

describe("review and learning (#426)", () => {
  const put = (route: { PUT: unknown }, date: string, body: unknown, via: Via = "key") =>
    call(route.PUT, "PUT", { params: { date }, body, via });

  it("keeps one review per day with the newer text", async () => {
    state.keyName = "improvement-agent";
    const first = await put(review, "2026-12-30", { title: "Tuesday", body: "Old" });
    const second = await put(review, "2026-12-30", { body: "New" });
    expect([first.status, second.status]).toEqual([200, 200]);
    const list = await read("2026-12-30", "2026-12-30");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: first.data.id,
      kind: "review",
      source: "improvement",
      title: null,
      body: "New",
    });
  });

  it("keeps review, learning and other days apart", async () => {
    await put(review, "2026-12-30", { body: "Review" });
    await put(learning, "2026-12-30", { body: "Learning" });
    await put(review, "2026-12-31", { body: "Next day" });
    const bodies = (list: DashboardEntry[]) => list.map((item) => item.body).sort();
    expect(bodies(await read("2026-12-30", "2026-12-30"))).toEqual(["Learning", "Review"]);
    expect(await read("2026-12-30", "2026-12-31")).toHaveLength(3);
  });

  it("refuses a bad date, an empty or too long text and a source in the body", async () => {
    for (const [date, body] of [
      ["2026-02-30", { body: "x" }],
      ["yesterday", { body: "x" }],
      ["2026-12-30", { body: " " }],
      ["2026-12-30", { body: "x".repeat(4001) }],
      ["2026-12-30", { body: "x", source: "manager" }],
    ] as const) {
      expect((await put(review, date, body)).status, date).toBe(422);
    }
    expect((await put(review, "2026-12-30", { body: "x".repeat(4000) })).status).toBe(200);
  });
});

describe("important items and notes (#426)", () => {
  it("creates several per day and deletes one of them, also with a key", async () => {
    const body = { date: "2026-12-31", kind: "important", title: "Call", body: "Before noon" };
    const first = await call(entries.POST, "POST", { body, via: "key" });
    const second = await call(entries.POST, "POST", { body: { ...body, kind: "note" } });
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.response.headers.get("Location")).toBe(
      `/api/v1/dashboard/entries/${first.data.id}`,
    );
    expect([first.data.source, second.data.source]).toEqual(["manager", "ui"]);

    const remove = () =>
      call(entry.DELETE, "DELETE", { params: { id: first.data.id }, via: "key" });
    expect((await remove()).status).toBe(204);
    expect((await remove()).status).toBe(404);
    expect((await read("2026-12-31", "2026-12-31")).map((item) => item.id)).toEqual([
      second.data.id,
    ]);
  });

  it("answers 404 for another kind, a foreign and a malformed id", async () => {
    const [suggestion] = (await suggest([create("a")])).data;
    const note = await api.createDashboardEntry(
      { date: "2026-12-31", kind: "note", title: null, body: "Mine" },
      "ui",
    );
    const remove = async (id: string) =>
      (await call(entry.DELETE, "DELETE", { params: { id }, via: "key" })).status;
    expect(await remove(suggestion.id)).toBe(404);
    expect(await remove("nope")).toBe(404);
    await signIn();
    expect(await remove(note.id)).toBe(404);
  });

  it("refuses other kinds in the body", async () => {
    const body = { date: "2026-12-31", kind: "review", body: "x" };
    expect((await call(entries.POST, "POST", { body, via: "key" })).status).toBe(422);
  });
});

describe("limit for important items and notes (#640)", () => {
  const post = (date = "2026-12-31", kind = "note") =>
    call(entries.POST, "POST", { body: { date, kind, body: "x" }, via: "key" });
  const count = () => db.$count(dashboardEntries, eq(dashboardEntries.userId, state.userId!));
  /** Rows written directly, half of them of each kind. */
  const fill = (rows: number, createdAt = new Date()) =>
    db.insert(dashboardEntries).values(
      Array.from({ length: rows }, (_, i) => ({
        id: crypto.randomUUID(),
        userId: state.userId!,
        date: "2026-12-31",
        kind: i % 2 ? ("note" as const) : ("important" as const),
        source: "manager" as const,
        body: "x",
        createdAt,
      })),
    );

  it("accepts the 50th and refuses the next one, whatever its kind and date", async () => {
    await fill(NOTES_PER_DAY_MAX - 1);
    expect((await post()).status).toBe(201);
    for (const refused of [await post(), await post("2026-01-01", "important")]) {
      expect(refused.status).toBe(409);
      expect(refused.error.code).toBe("conflict");
      expect(refused.error.message).toContain("50");
    }
    expect(await count()).toBe(NOTES_PER_DAY_MAX);
  });

  it("saves exactly one of two requests for the last place", async () => {
    await fill(NOTES_PER_DAY_MAX - 1);
    const answers = await Promise.all([post(), post()]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(await count()).toBe(NOTES_PER_DAY_MAX);
  });

  it("has room again after a delete", async () => {
    await fill(NOTES_PER_DAY_MAX - 1);
    const { data } = await post();
    await call(entry.DELETE, "DELETE", { params: { id: data.id }, via: "key" });
    expect((await post()).status).toBe(201);
  });

  it("doesn't count entries older than 24 hours", async () => {
    await fill(NOTES_PER_DAY_MAX, new Date(Date.now() - 86_400_000 - 1000));
    expect((await post()).status).toBe(201);
  });

  it("leaves the review, both lists and other users alone", async () => {
    await fill(NOTES_PER_DAY_MAX);
    const params = { date: "2026-12-31" };
    const written = await call(review.PUT, "PUT", { params, body: { body: "Good" }, via: "key" });
    expect(written.status).toBe(200);
    expect((await suggest([create("a")])).status).toBe(200);
    expect((await wait([check("b")])).status).toBe(200);
    await signIn();
    expect((await post()).status).toBe(201);
  });
});

describe("reading (#426)", () => {
  it("needs a valid range of at most a year", async () => {
    for (const query of [
      "",
      "?from=2026-12-31",
      "?from=2026-12-31&to=2026-12-30",
      "?from=2025-01-01&to=2026-12-31",
      "?from=2026-12-31&to=2026-12-31&kind=note",
    ]) {
      expect((await call(range.GET, "GET", { query })).status, query).toBe(422);
    }
    expect((await call(range.GET, "GET", { query: "?from=2026-01-01&to=2026-12-31" })).status).toBe(
      200,
    );
  });

  it("returns open items from an older run, decided ones only for their day", async () => {
    const list = (await suggest([create("a"), create("b")])).data as DashboardEntry[];
    await decide(list[1].id, "dismiss");
    await db
      .update(dashboardEntries)
      .set({ date: "2026-01-05" })
      .where(eq(dashboardEntries.userId, api.ctx.userId));
    expect(keysOf(await read("2026-12-30", "2026-12-31"))).toEqual(["a"]);
    expect(keysOf(await read("2026-01-05", "2026-01-05"))).toEqual(["a", "b"]);
  });

  it("never shows another user's entries", async () => {
    await suggest([create("a")]);
    await signIn();
    expect(await read("2026-01-01", "2026-12-31")).toEqual([]);
  });
});

describe("replacing the lists (#426)", () => {
  it("replaces the open list in the order sent and keeps the id of an item sent again", async () => {
    await suggest([create("a"), create("b")]);
    const second = await suggest([create("c"), create("b", { title: "Renamed" })]);
    expect(second.status).toBe(200);
    expect(keysOf(second.data)).toEqual(["c", "b"]);
    expect(second.data[1]).toMatchObject({ title: "Renamed", source: "manager" });
    expect((await suggest([])).data).toEqual([]);
  });

  it("refuses 6 suggestions and keeps the old list", async () => {
    const before = (await suggest([create("old")])).data as DashboardEntry[];
    const tooMany = await suggest(["1", "2", "3", "4", "5", "6"].map((key) => create(key)));
    expect(tooMany.status).toBe(422);
    expect(await read(before[0].date, before[0].date)).toEqual(before);
  });

  it("keeps the old list when one item is refused", async () => {
    await suggest([create("old")]);
    const other = await signIn();
    const foreign = await other.createTask(newTask());
    actAs(api.ctx.userId);
    const refused = await suggest([create("new"), move("m", foreign.id)]);
    expect(refused.status).toBe(422);
    expect(refused.error.details.issues[0].path).toBe("items.1.taskId");
    expect(keysOf(await read("2026-01-01", "2026-12-31"))).toEqual(["old"]);
  });

  it("refuses duplicate keys, a missing reason and an action of the other list", async () => {
    const task = await api.createTask(newTask());
    expect((await suggest([create("a"), create("a")])).status).toBe(422);
    expect((await suggest([create("a", { reason: "" })])).status).toBe(422);
    expect((await suggest([confirmDone("a", task.id)])).status).toBe(422);
    expect((await wait([create("a")])).status).toBe(422);
  });

  it("skips a suggestion dismissed yesterday and shows it again after 30 days", async () => {
    const [item] = (await suggest([create("a")])).data;
    await decide(item.id, "dismiss");
    await decidedDaysAgo(item.id, 1);
    expect(keysOf((await suggest([create("a"), create("b")])).data)).toEqual(["b"]);
    await decidedDaysAgo(item.id, 31);
    expect(keysOf((await suggest([create("a"), create("b")])).data)).toEqual(["a", "b"]);
  });

  it("never brings back an accepted item, and leaves the other list alone", async () => {
    const [done] = (await wait([check("menu"), check("other")])).data;
    await decide(done.id, "accept");
    await decidedDaysAgo(done.id, 90);
    await suggest([create("a")]);
    expect(keysOf((await wait([check("menu"), check("other")])).data)).toEqual(["other"]);
    await wait([]);
    expect(keysOf((await suggest([create("a")])).data)).toEqual(["a"]);
  });

  it("needs a saved time zone", async () => {
    actAs(await createTestUser(db));
    const refused = await suggest([create("a")]);
    expect(refused.status).toBe(422);
    expect(refused.error.details.issues[0].path).toBe("timeZone");
  });
});

describe("control characters in a suggestion (#665)", () => {
  const accept = async (extra: object) => {
    const [item] = (await suggest([create("a", extra)])).data as DashboardEntry[];
    return decide(item.id, "accept");
  };

  it("creates the task without them", async () => {
    const accepted = await accept({ title: "\u0001 Bu\u0002y milk", body: "one\u0003\n\ttwo" });
    expect(accepted.status).toBe(200);
    const task = (await api.getTask(accepted.data.taskId))!;
    expect([task.title, task.notes]).toEqual(["Buy milk", "one\n\ttwo"]);
  });

  it("leaves out notes of nothing else", async () => {
    const accepted = await accept({ body: "\u0001" });
    expect((await api.getTask(accepted.data.taskId))!.notes).toBeUndefined();
  });

  it("refuses a title of nothing else and stores nothing", async () => {
    const refused = await accept({ title: "\u0001 \u0002" });
    expect(refused.status).toBe(422);
    expect(refused.error.details.issues[0].path).toBe("title");
    expect(await db.$count(tasks, eq(tasks.userId, api.ctx.userId))).toBe(0);
    const [row] = await db
      .select()
      .from(dashboardEntries)
      .where(eq(dashboardEntries.userId, api.ctx.userId));
    expect([row.state, row.taskId]).toEqual(["open", null]);
  });
});

describe("owner only (#673)", () => {
  const params = { date: "2026-12-31" };
  const daily = { body: "x" };
  const query = "?from=2026-12-31&to=2026-12-31";
  /** Every route once, with a request that works for the owner: `id` is a note, `item` a suggestion. */
  const routes = (id: string, item: string) => [
    { name: "range", route: range.GET, method: "GET", query },
    { name: "review", route: review.PUT, method: "PUT", params, body: daily },
    { name: "learning", route: learning.PUT, method: "PUT", params, body: daily },
    {
      name: "create",
      route: entries.POST,
      method: "POST",
      body: { date: params.date, kind: "note", body: "x" },
    },
    {
      name: "decision",
      route: decision.POST,
      method: "POST",
      params: { id: item },
      body: { decision: "accept" },
      sessionOnly: true,
    },
    { name: "suggestions", route: suggestions.PUT, method: "PUT", body: { items: [create("b")] } },
    { name: "waiting", route: waiting.PUT, method: "PUT", body: { items: [check("c")] } },
    { name: "delete", route: entry.DELETE, method: "DELETE", params: { id } },
  ];

  /** One note and one open suggestion of the signed-in user. */
  async function seed() {
    const body = { date: params.date, kind: "note", body: "Mine" };
    const note = (await call(entries.POST, "POST", { body })).data as DashboardEntry;
    const [item] = (await suggest([create("a")], "session")).data as DashboardEntry[];
    return routes(note.id, item.id);
  }
  const rows = () => db.select().from(dashboardEntries).orderBy(dashboardEntries.id);
  const notFound = async () => (await (await unknown.GET()).json()).error;

  /** Every route answers like an unknown path, with a session and with a key, and no row changes. */
  async function expectUnknown(all: ReturnType<typeof routes>) {
    const before = await rows();
    const expected = await notFound();
    for (const { name, route, method, sessionOnly, ...options } of all) {
      const attempts: CallOptions[] = [options, { ...options, query: "?nope=1" }];
      if ("body" in options) attempts.push({ ...options, body: { nope: true } });
      for (const attempt of attempts) {
        for (const via of sessionOnly ? (["session"] as const) : (["session", "key"] as const)) {
          const result = await call(route, method, { ...attempt, via });
          expect(result.status, `${name} ${via}`).toBe(404);
          expect(result.error, `${name} ${via}`).toEqual(expected);
        }
      }
    }
    expect(await rows()).toEqual(before);
    expect(await db.$count(tasks, eq(tasks.userId, state.userId!))).toBe(0);
  }

  it("answers the owner on every route, with the session and with a key", async () => {
    for (const via of ["session", "key"] as const) {
      await signIn();
      for (const { name, route, method, sessionOnly, ...options } of await seed()) {
        const { status } = await call(route, method, {
          ...options,
          via: sessionOnly ? "session" : via,
        });
        expect([200, 201, 204], `${name} ${via}`).toContain(status);
      }
    }
  });

  it("answers another user like an unknown path and stores nothing", async () => {
    const mine = await seed();
    const ownerId = state.ownerId;
    await signIn();
    const own = await seed();
    state.ownerId = ownerId;
    await expectUnknown(mine);
    await expectUnknown(own);
  });

  it("answers every user like an unknown path while no owner is configured", async () => {
    const own = await seed();
    state.ownerId = null;
    await expectUnknown(own);
  });

  it("checks the owner before the name of the key", async () => {
    const [, ...writes] = await seed();
    state.ownerId = null;
    state.keyName = "n8n";
    for (const { name, route, method, sessionOnly, ...options } of writes) {
      if (sessionOnly) continue;
      expect((await call(route, method, { ...options, via: "key" })).status, name).toBe(404);
    }
  });
});

describe("who may write (#426)", () => {
  const writes = (id: string) => [
    () =>
      call(review.PUT, "PUT", { params: { date: "2026-12-31" }, body: { body: "x" }, via: "key" }),
    () =>
      call(learning.PUT, "PUT", {
        params: { date: "2026-12-31" },
        body: { body: "x" },
        via: "key",
      }),
    () =>
      call(entries.POST, "POST", {
        body: { date: "2026-12-31", kind: "note", body: "x" },
        via: "key",
      }),
    () => call(entry.DELETE, "DELETE", { params: { id }, via: "key" }),
    () => suggest([]),
    () => wait([]),
  ];

  it("answers 403 on every write without dashboard:write, also with every other scope", async () => {
    state.scopes = ["read", "write", "health:read", "health:write"];
    for (const write of writes(crypto.randomUUID())) expect((await write()).status).toBe(403);
  });

  it("answers 403 to a key that isn't named after an agent", async () => {
    state.keyName = "n8n";
    for (const write of writes(crypto.randomUUID())) expect((await write()).status).toBe(403);
  });

  it("lets only the manager key replace the lists", async () => {
    state.keyName = "work-agent";
    expect((await suggest([])).status).toBe(403);
    expect((await wait([])).status).toBe(403);
    const body = { date: "2026-12-31", kind: "note", body: "x" };
    expect((await call(entries.POST, "POST", { body, via: "key" })).data.source).toBe("work");
  });

  it("refuses every decision with a key, even with every scope, and changes no task", async () => {
    const [item] = (await suggest([create("a")])).data;
    state.scopes = ["read", "write", "health:read", "health:write", "dashboard:write"];
    for (const choice of ["accept", "dismiss", "undo"]) {
      expect((await decide(item.id, choice, "key")).status).toBe(403);
    }
    expect(await api.getTasks()).toEqual([]);
  });
});

describe("a run between reading and clicking (#426)", () => {
  it("keeps the id when only the reason or the order changed", async () => {
    const task = await api.createTask(newTask());
    const list = [create("a"), move("m", task.id)];
    const first = (await suggest(list)).data as DashboardEntry[];
    const again = await suggest([
      { ...move("m", task.id.toUpperCase()), reason: "Newer reason" },
      create("a"),
    ]);
    expect(again.data.map((item: DashboardEntry) => item.id)).toEqual([first[1].id, first[0].id]);
    expect(again.data[0].reason).toBe("Newer reason");
  });

  it("answers 404 to a click on an item that says or does something else now", async () => {
    const task = await api.createTask(newTask({ title: "Untouched" }));
    const other = await api.createTask(newTask({ title: "Untouched too" }));
    const steps = [
      create("k"),
      create("k", { title: "Other title" }),
      create("k", { title: "Other title", body: "Other notes" }),
      { ...move("k", task.id), title: "Other title" },
      { ...move("k", other.id), title: "Other title" },
    ];
    let seen: DashboardEntry | null = null;
    for (const step of steps) {
      const [item] = (await suggest([step])).data as DashboardEntry[];
      if (seen) expect((await decide(seen.id, "accept")).status).toBe(404);
      seen = item;
    }
    expect((await api.getTasks()).map((t) => t.dueDate)).toEqual([null, null]);
    expect((await decide(seen!.id, "accept")).status).toBe(200);
  });
});

describe("decisions (#426)", () => {
  it("creates exactly one task when accepted twice at the same time, and undoes it", async () => {
    const [item] = (await suggest([create("a", { body: "Details" })])).data;
    const both = await Promise.all([decide(item.id, "accept"), decide(item.id, "accept")]);
    expect(both.map((result) => result.status)).toEqual([200, 200]);
    const [task, ...others] = await api.getTasks();
    expect(others).toEqual([]);
    expect(task).toMatchObject({
      title: "Task a",
      notes: "Details",
      status: "open",
      dueDate: null,
    });
    expect(both[1].data).toMatchObject({ state: "accepted", taskId: task.id });

    const undone = await decide(item.id, "undo");
    expect(undone.data).toMatchObject({ state: "open", taskId: null, decidedAt: null });
    expect(await api.getTasks()).toEqual([]);
  });

  it("moves a backlog task to today in the user's time zone and back", async () => {
    // 23:30 UTC on 30 December is already the 31st in Berlin.
    const now = new Date("2026-12-30T23:30:00.000Z");
    const task = await api.createTask(newTask({ title: "Old" }));
    const [item] = (await suggest([move("m", task.id)])).data;
    await api.decideDashboardEntry(item.id, "accept", now);
    expect(await api.getTask(task.id)).toMatchObject({
      dueDate: "2026-12-30T23:00:00.000Z",
      allDay: true,
    });
    expect((await decide(item.id, "undo")).status).toBe(200);
    expect(await api.getTask(task.id)).toMatchObject({ dueDate: null, allDay: false });
  });

  it("keeps the time of day of a dated task and restores its day on undo", async () => {
    const now = new Date("2026-12-31T09:00:00.000Z");
    const due = { dueDate: "2026-12-28T14:00:00.000Z", allDay: false };
    const task = await api.createTask(newTask(due));
    const [item] = (await suggest([move("m", task.id)])).data;
    await api.decideDashboardEntry(item.id, "accept", now);
    expect(await api.getTask(task.id)).toMatchObject({
      dueDate: "2026-12-31T14:00:00.000Z",
      allDay: false,
    });
    expect((await decide(item.id, "undo")).status).toBe(200);
    expect(await api.getTask(task.id)).toMatchObject(due);
  });

  it("never moves an occurrence of a series: 422 for the run, 409 for the click", async () => {
    await api.createTaskSeries(newSeries());
    const [occurrence] = await api.getTasks();
    await suggest([create("old")]);
    const refused = await suggest([create("a"), move("m", occurrence.id)]);
    expect(refused.status).toBe(422);
    expect(refused.error.details.issues).toEqual([
      { path: "items.1.taskId", message: "An occurrence of a series can't be moved" },
    ]);
    // The task became an occurrence after the run.
    const task = await api.createTask(newTask());
    const [item] = (await suggest([move("m", task.id)])).data;
    const { seriesId } = occurrence;
    await db
      .update(tasks)
      .set({ seriesId, occurrenceDate: "2026-12-28" })
      .where(eq(tasks.id, task.id));
    const before = await api.getTask(task.id);
    expect((await decide(item.id, "accept")).status).toBe(409);
    expect(await api.getTask(task.id)).toEqual(before);
  });

  it("completes an occurrence of a series like any other task", async () => {
    await api.createTaskSeries(newSeries());
    const [occurrence] = await api.getTasks();
    const [item] = (await wait([confirmDone("d", occurrence.id)])).data;
    expect((await decide(item.id, "accept")).status).toBe(200);
    expect((await api.getTask(occurrence.id))?.status).toBe("done");
  });

  it("completes only the confirmed task and reopens it on undo", async () => {
    const task = await api.createTask(newTask());
    const other = await api.createTask(newTask());
    const [item] = (await wait([confirmDone("d", task.id)])).data;
    expect((await decide(item.id, "accept")).status).toBe(200);
    expect((await api.getTask(task.id))?.status).toBe("done");
    expect((await api.getTask(other.id))?.status).toBe("open");
    await decide(item.id, "undo");
    expect(await api.getTask(task.id)).toMatchObject({ status: "open", completedAt: null });
  });

  it("notes a check without touching a task", async () => {
    const [item] = (await wait([check("menu")])).data;
    expect((await decide(item.id, "accept")).data).toMatchObject({
      state: "accepted",
      decidedAt: expect.any(String),
    });
    expect(await api.getTasks()).toEqual([]);
    expect((await decide(item.id, "undo")).data.state).toBe("open");
  });

  it("answers 409 and changes nothing when the task is gone or already done", async () => {
    const gone = await api.createTask(newTask());
    const done = await api.createTask(newTask());
    const list = (await suggest([move("gone", gone.id), move("done", done.id)])).data;
    await api.deleteTask(gone.id);
    const before = await api.updateTask(done.id, { status: "done" });
    for (const item of list) {
      const refused = await decide(item.id, "accept");
      expect([refused.status, refused.error.code]).toEqual([409, "conflict"]);
    }
    expect(await api.getTask(done.id)).toEqual(before);
    const today = list[0].date;
    expect((await read(today, today)).map((item) => item.state)).toEqual(["open", "open"]);
  });

  it("refuses to undo when the task was changed since", async () => {
    const [item] = (await suggest([create("a")])).data;
    const { taskId } = (await decide(item.id, "accept")).data;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await api.updateTask(taskId, { notes: "Worked on it" });
    expect((await decide(item.id, "undo")).status).toBe(409);
    expect((await api.getTask(taskId))?.notes).toBe("Worked on it");
  });

  it("refuses the opposite decision and an undo into a full list", async () => {
    const [item] = (await suggest([create("a")])).data;
    await decide(item.id, "dismiss");
    expect((await decide(item.id, "accept")).status).toBe(409);
    await suggest(["1", "2", "3", "4", "5"].map((key) => create(key)));
    expect((await decide(item.id, "undo")).status).toBe(409);
    await suggest([]);
    expect((await decide(item.id, "undo")).data.state).toBe("open");
  });

  it("answers 404 for a foreign, unknown or malformed id and 422 for anything else", async () => {
    const [item] = (await suggest([create("a")])).data;
    const note = await api.createDashboardEntry(
      { date: "2026-12-31", kind: "note", title: null, body: "x" },
      "ui",
    );
    expect((await decide(note.id, "accept")).status).toBe(422);
    expect((await decide(item.id, "maybe")).status).toBe(422);
    expect((await decide(crypto.randomUUID(), "accept")).status).toBe(404);
    expect((await decide("nope", "accept")).status).toBe(404);
    const other = await signIn();
    expect((await decide(item.id, "accept")).status).toBe(404);
    expect(await other.getTasks()).toEqual([]);
  });
});
