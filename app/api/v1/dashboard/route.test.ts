import type { PGlite } from "@electric-sql/pglite";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DASHBOARD_MAX } from "@/lib/constants/limits";
import { NO_CONTROL_CHARACTERS } from "@/lib/domain/controlCharacters";
import type { ApiKeyScope } from "@/lib/types/apiKeys";
import { NOTES_PER_DAY_MAX, type DashboardEntry } from "@/lib/types/dashboard";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services, type Services } from "@/server/services";
import { MAX_FULL_READS, MAX_WAITING_FULL_READS } from "@/server/api/readSlot";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSeries, newTask } from "@/server/test/fixtures";
import { holdReads, isWaiting } from "@/server/test/readSlots";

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

const { dashboardEntries, tasks } = schema;

let db: Database;
let client: PGlite;
let close: () => Promise<void>;
let api: Services;

beforeAll(async () => {
  ({ db, client, close } = await createTestDb());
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

const mine = () => eq(dashboardEntries.userId, state.userId!);
const rowsOf = (...kinds: DashboardEntry["kind"][]) =>
  db
    .select()
    .from(dashboardEntries)
    .where(and(mine(), inArray(dashboardEntries.kind, kinds)))
    .orderBy(dashboardEntries.id);

describe("limits for stored entries (#674)", () => {
  /** Old notes, written directly, so the daily limit doesn't count them. */
  const fill = (rows: number, body = "x") =>
    db.execute(sql`
      insert into ${dashboardEntries} (id, user_id, date, kind, source, body, created_at)
      select gen_random_uuid(), ${state.userId}::uuid, '2026-01-01',
        (case when n % 2 = 0 then 'note' else 'important' end)::dashboard_kind, 'manager', ${body},
        now() - interval '2 days'
      from generate_series(1, ${rows}::int) n`);
  /** Notes of 8,000 bytes up to less than one more, then one that leaves `free` bytes. */
  async function fillText(free: number) {
    const rows = Math.floor(DASHBOARD_MAX.textBytes / 8000);
    await fill(rows, "ä".repeat(4000));
    await fill(1, "x".repeat(DASHBOARD_MAX.textBytes - rows * 8000 - free));
  }
  const note = (body = "x", title: string | null = null) =>
    call(entries.POST, "POST", {
      body: { date: "2026-12-31", kind: "note", title, body },
      via: "key",
    });
  const putReview = (body: string, title: string | null = null) =>
    call(review.PUT, "PUT", { params: { date: "2026-12-30" }, body: { title, body }, via: "key" });
  const putLearning = (body: string) =>
    call(learning.PUT, "PUT", { params: { date: "2026-12-30" }, body: { body }, via: "key" });
  const stored = () => rowsOf("review", "learning", "important", "note");

  const FULL =
    "The dashboard is full: at most 5,000 reviews, learning entries, important items and notes. Delete an important item or a note to make room.";
  const FULL_TEXT =
    "The dashboard is full: at most 5 MB of text in reviews, learning entries, important items and notes. Delete an important item or a note to make room.";

  it("gives the last place to exactly one of two requests and names the limit", async () => {
    await fill(DASHBOARD_MAX.entries - 1);
    const answers = await Promise.all([note(), putReview("Good")]);
    const [refused, ...others] = answers.filter((answer) => answer.status === 409);
    expect(others).toEqual([]);
    expect([refused.error.code, refused.error.message]).toEqual(["conflict", FULL]);
    for (const more of [await note(), await putLearning("Learned")]) expect(more.status).toBe(409);
    expect(await stored()).toHaveLength(DASHBOARD_MAX.entries);
  });

  it("takes the dashboard lock before it reads or writes an entry", async () => {
    const [item] = (await suggest([create("a")])).data as DashboardEntry[];
    // PGlite runs one transaction after another, so the order of the statements stands in for a race.
    const statements: { query: string; params: unknown[] }[] = [];
    const logger = {
      logQuery: (query: string, params: unknown[]) => statements.push({ query, params }),
    };
    const logged = services({
      db: drizzle(client, { schema, logger }),
      userId: state.userId!,
      source: "ui",
    });
    const text = { title: null, body: "x" };
    const writes = {
      note: () => logged.createDashboardEntry({ date: "2026-12-31", kind: "note", ...text }, "ui"),
      "new review": () => logged.putDailyEntry("2026-12-31", "review", text, "ui"),
      "same review": () => logged.putDailyEntry("2026-12-31", "review", text, "ui"),
      decision: () => logged.decideDashboardEntry(item.id, "dismiss"),
    };
    for (const [name, write] of Object.entries(writes)) {
      statements.length = 0;
      await write();
      const lock = statements.findIndex(
        ({ query, params }) =>
          query.includes("pg_advisory_xact_lock") &&
          params.includes(`dashboard_entries:${state.userId}`),
      );
      const firstUse = statements.findIndex(({ query }) => query.includes('"dashboard_entries"'));
      expect(lock, name).toBeGreaterThanOrEqual(0);
      expect(firstUse, name).toBeGreaterThan(lock);
    }
  });

  it("counts the text of titles and bodies in bytes", async () => {
    await fillText(10);
    const before = await stored();
    for (const refused of [
      await note("ä".repeat(6)),
      await note("ä".repeat(5), "x"),
      await putReview("ä".repeat(5), "x"),
      await putLearning("ä".repeat(6)),
    ]) {
      expect([refused.status, refused.error.message]).toEqual([409, FULL_TEXT]);
    }
    expect(await stored()).toEqual(before);
    expect((await note("ä".repeat(4), "ä")).status).toBe(201);
    expect((await note("x")).status).toBe(409);
  });

  it("refuses to replace a review by a longer one when the text is full, and keeps the old one", async () => {
    await putReview("ä", "Day");
    await fillText(5); // the review has 5 bytes
    const before = await rowsOf("review");
    const refused = await putReview("äb", "Day");
    expect([refused.status, refused.error.message]).toEqual([409, FULL_TEXT]);
    expect(await rowsOf("review")).toEqual(before);
  });

  it("replaces a review by one that isn't longer, also above both limits", async () => {
    await putReview("äää", "Day");
    await fillText(0);
    await fill(DASHBOARD_MAX.entries);
    for (const [body, title] of [
      ["abcdef", "Day"],
      ["abcdefghi", null],
      ["short", null],
    ] as const) {
      const answer = await putReview(body, title);
      expect([answer.status, answer.data.body]).toEqual([200, body]);
    }
    expect((await putReview("longer")).status).toBe(409);
  });

  it("replaces a review by a longer one while only the number of entries is at its limit", async () => {
    await putReview("x");
    await fill(DASHBOARD_MAX.entries);
    expect((await putReview("longer")).status).toBe(200);
  });

  it("has room again after a delete", async () => {
    await fill(DASHBOARD_MAX.entries);
    expect((await note()).status).toBe(409);
    const [{ id }] = await stored();
    expect((await call(entry.DELETE, "DELETE", { params: { id }, via: "key" })).status).toBe(204);
    expect((await note()).status).toBe(201);
    expect((await note()).status).toBe(409);
  });

  it("still replaces and decides both lists when the entries are full", async () => {
    await fillText(0);
    await fill(DASHBOARD_MAX.entries);
    const before = await stored();
    for (const list of [
      await suggest([create("a", { body: "Details" }), create("b")]),
      await wait([check("c"), check("d")]),
    ]) {
      expect(list.status).toBe(200);
      const [accept, dismiss] = list.data as DashboardEntry[];
      expect((await decide(accept.id, "accept")).status).toBe(200);
      expect((await decide(dismiss.id, "dismiss")).status).toBe(200);
      expect((await decide(dismiss.id, "undo")).status).toBe(200);
    }
    expect((await suggest([create("e")])).status).toBe(200);
    expect(await stored()).toEqual(before);
  });

  it("doesn't count lists, entries marked as deleted or other users", async () => {
    await fill(DASHBOARD_MAX.entries);
    await db.update(dashboardEntries).set({ deletedAt: new Date() }).where(mine());
    await suggest([create("a")]);
    await fill(DASHBOARD_MAX.entries - 1);
    await signIn();
    await fill(DASHBOARD_MAX.entries);
    actAs(api.ctx.userId);
    expect((await note()).status).toBe(201);
    expect((await note()).status).toBe(409);
  });
});

describe("decided items that are kept (#674)", () => {
  const MAX = DASHBOARD_MAX.decidedItems;
  /** `rows` decided items of both kinds and states, `old-1` the oldest; two in a row share a time. */
  const fillDecided = (rows: number) =>
    db.execute(sql`
      insert into ${dashboardEntries} (id, user_id, date, kind, source, title, body, item_key, position, reason, action, state, decided_at)
      select gen_random_uuid(), ${state.userId}::uuid, '2026-01-01',
        (case when n % 3 = 0 then 'waiting' else 'suggestion' end)::dashboard_kind, 'manager', 'Old', '',
        'old-' || n, 0, 'Why', (case when n % 3 = 0 then 'confirm_check' else 'create_task' end)::dashboard_action,
        (case when n % 2 = 0 then 'accepted' else 'dismissed' end)::dashboard_state,
        now() - interval '40 days' + (n / 2) * interval '1 minute'
      from generate_series(1, ${rows}::int) n`);
  const items = () => rowsOf("suggestion", "waiting");
  const decidedKeys = async () =>
    (await items()).filter((row) => row.decidedAt).map((row) => row.itemKey!);

  it.each(["accept", "dismiss"])("removes only the oldest one with the next %s", async (choice) => {
    await fillDecided(MAX);
    const before = await decidedKeys();
    const [item] = (await suggest([create("new")])).data as DashboardEntry[];
    const decided = await decide(item.id, choice);
    expect(decided.status).toBe(200);
    const after = await decidedKeys();
    expect(after).toHaveLength(MAX);
    expect(after.sort()).toEqual([...before.filter((key) => key !== "old-1"), "new"].sort());
  });

  it("counts both lists together and removes everything above the limit at once", async () => {
    await fillDecided(MAX + 21); // old-22 and old-23 share a time: the id decides
    const [item] = (await wait([check("new")])).data as DashboardEntry[];
    await decide(item.id, "accept");
    const after = await decidedKeys();
    expect(after).toHaveLength(MAX);
    expect(after).toContain("new");
    for (let n = 1; n <= 21; n++) expect(after).not.toContain(`old-${n}`);
  });

  it("leaves open items, entries, tasks and other accounts alone", async () => {
    await fillDecided(MAX);
    const other = state.userId!;
    await signIn();
    const task = await services({ db, userId: state.userId!, source: "ui" }).createTask(newTask());
    await fillDecided(MAX + 5);
    await call(review.PUT, "PUT", { params: { date: "2026-01-01" }, body: { body: "Good" } });
    await call(entries.POST, "POST", { body: { date: "2026-01-01", kind: "note", body: "x" } });
    const open = (await wait([confirmDone("open", task.id), check("new")])).data;
    const snapshot = async () => ({
      entries: await rowsOf("review", "note"),
      open: (await items()).filter((row) => row.itemKey === "open"),
      tasks: await db.select().from(tasks).where(eq(tasks.userId, state.userId!)),
    });
    const before = await snapshot();
    expect(before.open).toHaveLength(1);
    await decide(open[1].id, "dismiss");
    expect(await snapshot()).toEqual(before);
    expect(await decidedKeys()).toHaveLength(MAX);
    state.userId = other;
    expect(await decidedKeys()).toHaveLength(MAX);
  });

  it("undoes the newest decision, with the task it created", async () => {
    await fillDecided(MAX);
    const [item] = (await suggest([create("new")])).data as DashboardEntry[];
    await decide(item.id, "accept");
    const user = services({ db, userId: state.userId!, source: "ui" });
    expect(await user.getTasks()).toHaveLength(1);
    const undone = await decide(item.id, "undo");
    expect(undone.data).toMatchObject({ state: "open", taskId: null, decidedAt: null });
    expect(await user.getTasks()).toEqual([]);
    expect(await decidedKeys()).toHaveLength(MAX - 1);
  });

  it("keeps the item just decided when all others have a later time", async () => {
    await fillDecided(MAX);
    await db
      .update(dashboardEntries)
      .set({ decidedAt: new Date(Date.now() + 86_400_000) })
      .where(mine());
    const [item] = (await suggest([create("new")])).data as DashboardEntry[];
    await decide(item.id, "dismiss");
    const after = await decidedKeys();
    expect(after).toHaveLength(MAX);
    expect(after).toContain("new");
    expect((await decide(item.id, "undo")).data.state).toBe("open");
  });

  it("removes nothing when the decision is refused", async () => {
    await fillDecided(MAX + 1);
    const task = await api.createTask(newTask());
    const [item] = (await wait([confirmDone("gone", task.id)])).data as DashboardEntry[];
    await api.deleteTask(task.id);
    expect((await decide(item.id, "accept")).status).toBe(409);
    expect(await decidedKeys()).toHaveLength(MAX + 1);
  });
});

describe("deleted for good (#674)", () => {
  it.each(["note", "important"])("leaves no row of a deleted %s", async (kind) => {
    const body = { date: "2026-12-31", kind, body: "x" };
    const { data } = await call(entries.POST, "POST", { body });
    const other = await call(entries.POST, "POST", { body });
    const remove = () => call(entry.DELETE, "DELETE", { params: { id: data.id } });
    expect((await remove()).status).toBe(204);
    const left = await db.select({ id: dashboardEntries.id }).from(dashboardEntries).where(mine());
    expect(left).toEqual([{ id: other.data.id }]);
    expect((await remove()).status).toBe(404);
  });
});

describe("reading in turn (#674)", () => {
  const query = "?from=2026-12-31&to=2026-12-31";
  const get = (options: CallOptions = {}) => call(range.GET, "GET", { query, ...options });

  it("waits while another complete read is running, then gets the same content", async () => {
    await call(entries.POST, "POST", { body: { date: "2026-12-31", kind: "note", body: "x" } });
    await suggest([create("a")]);
    const before = (await get()).data;
    expect(before).toHaveLength(2);
    const others = holdReads(MAX_FULL_READS);
    const request = get();
    expect(await isWaiting(request)).toBe(true);
    await others.release();
    const answer = await request;
    expect([answer.status, answer.data]).toEqual([200, before]);
  });

  it("answers wrong parameters and everyone but the owner at once", async () => {
    const others = holdReads(MAX_FULL_READS + MAX_WAITING_FULL_READS);
    expect((await get()).status).toBe(429);
    for (const wrong of [
      "",
      "?from=2026-12-31",
      "?from=2026-12-31&to=2026-12-30",
      `${query}&x=1`,
    ]) {
      expect((await get({ query: wrong })).status, wrong).toBe(422);
    }
    state.ownerId = null;
    expect((await get()).status).toBe(404);
    await others.release();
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
  /** The API refuses such texts, so the row gets them in the database, as an older one holds them. */
  const accept = async (texts: { title?: string; body?: string }) => {
    const [item] = (await suggest([create("a")])).data as DashboardEntry[];
    await db.update(dashboardEntries).set(texts).where(eq(dashboardEntries.id, item.id));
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

describe("control characters in request bodies", () => {
  const params = { date: "2026-12-31" };
  const note = { date: "2026-12-31", kind: "note", body: "x" };
  const put = (route: unknown, body: object) => call(route, "PUT", { params, body, via: "key" });
  const post = (body: object) => call(entries.POST, "POST", { body, via: "key" });
  const rows = () =>
    db
      .select()
      .from(dashboardEntries)
      .where(eq(dashboardEntries.userId, api.ctx.userId))
      .orderBy(dashboardEntries.id);

  it("refuses them in every text with the path of the field and stores nothing", async () => {
    await put(review.PUT, { body: "Old" });
    await suggest([create("old")]);
    await wait([check("old")]);
    const before = await rows();
    const bad = "a\u0001b";
    const attempts: [string, () => ReturnType<typeof call>][] = [
      ["title", () => put(review.PUT, { title: bad, body: "x" })],
      // A trim would drop this one at the end of a title.
      ["title", () => put(review.PUT, { title: "a\u000c", body: "x" })],
      ["body", () => put(review.PUT, { body: "\u000b" })],
      ["title", () => put(learning.PUT, { title: bad, body: "x" })],
      ["body", () => put(learning.PUT, { body: bad })],
      ["title", () => post({ ...note, title: "\u001f" })],
      ["body", () => post({ ...note, body: bad })],
      ["items.1.key", () => suggest([create("a"), create(bad, { title: "T" })])],
      ["items.0.title", () => suggest([create("a", { title: bad })])],
      ["items.0.reason", () => suggest([create("a", { reason: bad })])],
      ["items.0.body", () => suggest([create("a", { body: bad })])],
      ["items.0.key", () => wait([{ ...check(bad), title: "T" }])],
      ["items.0.title", () => wait([{ ...check("c"), title: bad }])],
      ["items.0.reason", () => wait([{ ...check("c"), reason: bad }])],
      ["items.0.body", () => wait([{ ...check("c"), body: bad }])],
    ];
    for (const [path, attempt] of attempts) {
      const refused = await attempt();
      expect(refused.status, path).toBe(422);
      expect(refused.error.details.issues, path).toEqual([
        { path, message: NO_CONTROL_CHARACTERS },
      ]);
    }
    expect(await rows()).toEqual(before);
  });

  it("still takes tabs and line breaks", async () => {
    const text = "a\tb\r\nc";
    for (const route of [review.PUT, learning.PUT]) {
      expect((await put(route, { title: text, body: text })).data).toMatchObject({
        title: text,
        body: text,
      });
    }
    expect((await post({ ...note, title: text, body: text })).status).toBe(201);
    const extra = { key: text, reason: text, body: text };
    expect((await suggest([create("a", extra)])).data[0]).toMatchObject({
      itemKey: text,
      reason: text,
      body: text,
    });
    expect((await wait([{ ...check("c"), ...extra }])).status).toBe(200);
  });

  it("still reads, decides, exports and deletes stored entries that hold one", async () => {
    const stored = (await post(note)).data as DashboardEntry;
    const [item] = (await suggest([create("a")])).data as DashboardEntry[];
    const texts = { title: "T\u0001", body: "B\u0002" };
    await db.update(dashboardEntries).set(texts).where(eq(dashboardEntries.userId, api.ctx.userId));
    const listed = await read("2026-12-31", "2026-12-31");
    expect(listed.map(({ title, body }) => ({ title, body }))).toEqual([texts, texts]);
    expect((await decide(item.id, "dismiss")).status).toBe(200);
    expect((await api.exportAll()).dashboardEntries).toMatchObject([texts]);
    const removed = await call(entry.DELETE, "DELETE", { params: { id: stored.id } });
    expect(removed.status).toBe(204);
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
  // The tests compare all rows of the table, and the limit tests above leave thousands.
  beforeEach(async () => {
    await db.delete(dashboardEntries);
  });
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
