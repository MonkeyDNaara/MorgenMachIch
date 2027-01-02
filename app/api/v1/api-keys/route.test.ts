import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import type { ApiKey } from "@/lib/types/apiKeys";
import { apiKeys as apiKeysTable, tasks as tasksTable } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";

/**
 * API keys end to end (#315): the real handler with the real key check against PGlite, a fake
 * session (`state.session`) and a fake owner id. Requests with `Authorization: Bearer` never
 * use the session.
 */
const state = vi.hoisted(() => ({
  db: null as unknown,
  session: null as string | null,
  ownerId: null as string | null,
}));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  const { services } = await import("@/server/services");
  const { authenticateApiKey } = await import("@/server/services/apiKeys");
  const { createRateLimiter } = await import("@/server/auth/rateLimit");
  const { errorResponse } = await import("@/server/auth/requireUser");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.session
          ? { ok: true, userId: state.session, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      keys: {
        authenticate: (secret) => authenticateApiKey(state.db as Database, secret),
        limiter: createRateLimiter({ limit: 120, windowMs: 60_000 }),
      },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});
vi.mock("@/server/api/dailyPurge", () => ({ schedulePurge: vi.fn() }));
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const keys = await import("@/app/api/v1/api-keys/route");
const oneKey = await import("@/app/api/v1/api-keys/[id]/route");
const taskList = await import("@/app/api/v1/tasks/route");
const oneTask = await import("@/app/api/v1/tasks/[id]/route");
const labelList = await import("@/app/api/v1/labels/route");
const oneLabel = await import("@/app/api/v1/labels/[id]/route");
const workouts = await import("@/app/api/v1/workouts/route");
const oneWorkout = await import("@/app/api/v1/workouts/[id]/route");
const exercises = await import("@/app/api/v1/exercises/route");

const BASE = "http://localhost/api/v1";
const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });
const SINCE = "2026-01-01T00:00:00Z";
/** Task cursors may be at most 30 days old (#412). */
const RECENT = new Date(Date.now() - 86_400_000).toISOString();

let close: () => Promise<void>;
let db: Database;
let me: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  state.db = db;
});
afterAll(() => close());

beforeEach(async () => {
  me = await createTestUser(db, "Me");
  // The feeds need a settings row (#412); a real user gets it right after sign-in.
  await services({ db, userId: me, source: "ui" }).updateSettings({ timeZone: "Europe/Berlin" });
  state.session = me;
  state.ownerId = me;
});

function request(
  method: string,
  url: string,
  { key, body }: { key?: string; body?: unknown } = {},
) {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Creates something with the session through its route and returns it. */
async function viaSession<T>(
  route: (request: Request, context: typeof noParams) => Promise<Response>,
  url: string,
  body: unknown,
): Promise<T> {
  const response = await route(request("POST", url, { body }), noParams);
  expect(response.status).toBe(201);
  return (await response.json()).data as T;
}
const newTask = (title: string) =>
  viaSession<{ id: string }>(taskList.POST, `${BASE}/tasks`, { title });

/** Creates a key with the session and returns its secret. */
async function createKey(scopes: string[], source = "claude", name = scopes.join("+")) {
  const response = await keys.POST(
    request("POST", `${BASE}/api-keys`, { body: { name, scopes, source } }),
    noParams,
  );
  expect(response.status).toBe(201);
  return (await response.json()).data as { key: ApiKey; secret: string };
}

describe("API keys end to end (#315)", () => {
  it("a read-only key lists tasks but gets 403 on POST, and nothing is created", async () => {
    const { secret } = await createKey(["read"]);
    expect(
      (await taskList.GET(request("GET", `${BASE}/tasks`, { key: secret }), noParams)).status,
    ).toBe(200);
    const post = await taskList.POST(
      request("POST", `${BASE}/tasks`, { key: secret, body: { title: "From n8n" } }),
      noParams,
    );
    expect(post.status).toBe(403);
    expect(await services({ db, userId: me, source: "ui" }).getTasks()).toEqual([]);
  });

  it("a write key's rows carry its source", async () => {
    const { secret } = await createKey(["write"], "n8n");
    const post = await taskList.POST(
      request("POST", `${BASE}/tasks`, { key: secret, body: { title: "From n8n" } }),
      noParams,
    );
    expect(post.status).toBe(201);
    const [row] = await db.select().from(tasksTable).where(eq(tasksTable.userId, me));
    expect(row.source).toBe("n8n");
  });

  it("no key may delete a task or a label, whatever its scopes", async () => {
    const api = services({ db, userId: me, source: "ui" });
    const task = await newTask("Keep me");
    const label = await viaSession<{ id: string }>(labelList.POST, `${BASE}/labels`, {
      name: "Keep",
      color: LABEL_COLOR_HEXES[0],
    });
    const { secret } = await createKey([
      "read",
      "write",
      "health:read",
      "health:write",
      "dashboard:write",
    ]);
    expect(
      (
        await oneTask.DELETE(
          request("DELETE", `${BASE}/tasks/${task.id}`, { key: secret }),
          withId(task.id),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await oneLabel.DELETE(
          request("DELETE", `${BASE}/labels/${label.id}`, { key: secret }),
          withId(label.id),
        )
      ).status,
    ).toBe(403);
    expect(await api.getTask(task.id)).toBeDefined();
    expect(await api.getLabel(label.id)).toBeDefined();
  });

  it("training needs health:read; a read key gets 403; no key may change a workout", async () => {
    const api = services({ db, userId: me, source: "ui" });
    const {
      exercises: [squat],
    } = await api.ensureExercises(["Goblet squat"]);
    const workout = await viaSession<{ id: string }>(workouts.POST, `${BASE}/workouts`, {
      date: "2026-12-10",
      format: "sets",
      sets: [{ exerciseId: squat.id, round: 1, position: 0, reps: 12 }],
    });
    await api.completeWorkout(workout.id);
    const health = (await createKey(["health:read"], "claude", "Improvement Agent")).secret;
    const read = (await createKey(["read"])).secret;
    const feed = `${BASE}/workouts?status=completed&updatedSince=${SINCE}`;

    const ok = await workouts.GET(request("GET", feed, { key: health }), noParams);
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.items.map((w: { id: string }) => w.id)).toEqual([workout.id]);
    expect(
      (await exercises.GET(request("GET", `${BASE}/exercises`, { key: health }), noParams)).status,
    ).toBe(200);
    expect((await workouts.GET(request("GET", feed, { key: read }), noParams)).status).toBe(403);

    const patch = await oneWorkout.PATCH(
      request("PATCH", `${BASE}/workouts/${workout.id}`, { key: health, body: { notes: "x" } }),
      withId(workout.id),
    );
    expect(patch.status).toBe(403);
    expect((await api.getWorkout(workout.id))?.notes).toBeNull();
  });

  it.each(["health:read", "health:write", "dashboard:write"])(
    "only the owner can create a key with %s",
    async (scope) => {
      state.ownerId = null;
      const response = await keys.POST(
        request("POST", `${BASE}/api-keys`, {
          body: { name: "Agent", scopes: ["read", scope], source: "claude" },
        }),
        noParams,
      );
      expect(response.status).toBe(403);
      expect(await services({ db, userId: me, source: "ui" }).listApiKeys()).toEqual([]);
    },
  );

  it("a key can't list, create or revoke keys", async () => {
    const { key, secret } = await createKey(["read", "write"]);
    expect(
      (await keys.GET(request("GET", `${BASE}/api-keys`, { key: secret }), noParams)).status,
    ).toBe(403);
    const create = await keys.POST(
      request("POST", `${BASE}/api-keys`, {
        key: secret,
        body: { name: "Another", scopes: ["read"], source: "n8n" },
      }),
      noParams,
    );
    expect(create.status).toBe(403);
    const revoke = await oneKey.DELETE(
      request("DELETE", `${BASE}/api-keys/${key.id}`, { key: secret }),
      withId(key.id),
    );
    expect(revoke.status).toBe(403);
  });

  it("the secret is only in the create answer; the list shows name, prefix and scopes", async () => {
    const { key, secret } = await createKey(["read"], "claude", "Agent");
    const list = await keys.GET(request("GET", `${BASE}/api-keys`), noParams);
    const text = await list.text();
    expect(text).not.toContain(secret);
    expect(JSON.parse(text).data).toEqual([key]);
  });

  it("a revoked key gets 401 on its next request", async () => {
    const { key, secret } = await createKey(["read"]);
    const revoke = await oneKey.DELETE(
      request("DELETE", `${BASE}/api-keys/${key.id}`),
      withId(key.id),
    );
    expect(revoke.status).toBe(200);
    const after = await taskList.GET(request("GET", `${BASE}/tasks`, { key: secret }), noParams);
    expect(after.status).toBe(401);
  });

  it("an expired key gets 401 on its next request", async () => {
    const { key, secret } = await createKey(["read"]);
    await db
      .update(apiKeysTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiKeysTable.id, key.id));
    const response = await taskList.GET(request("GET", `${BASE}/tasks`, { key: secret }), noParams);
    expect(response.status).toBe(401);
  });

  it("limit and after without updatedSince are a 422", async () => {
    const response = await taskList.GET(request("GET", `${BASE}/tasks?limit=10`), noParams);
    expect(response.status).toBe(422);
    expect((await response.json()).error.details.issues[0].path).toBe("limit");
  });

  it("a feed page answers with hasMore and next", async () => {
    await newTask("One");
    await newTask("Two");
    const first = await taskList.GET(
      request("GET", `${BASE}/tasks?updatedSince=${RECENT}&limit=1`),
      noParams,
    );
    const page = await first.json();
    expect(page.meta).toMatchObject({ hasMore: true, next: expect.any(String) });
    const second = await taskList.GET(
      request("GET", `${BASE}/tasks?updatedSince=${RECENT}&limit=1&after=${page.meta.next}`),
      noParams,
    );
    const last = await second.json();
    expect(last.meta.hasMore).toBe(false);
    expect(last.meta.next).toBeUndefined();
    expect([...page.data.items, ...last.data.items]).toHaveLength(2);
  });
});
