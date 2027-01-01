import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";

/**
 * Feature test of the API umbrella #310: `docs/API.md` and the route files describe the same
 * endpoints, and every endpoint keeps the access rules — 401 without a credential, and even a
 * key with **every** scope gets 403 on `delete` and `session` routes. Then one session walks
 * through settings → labels → tasks → series → feed → backup → delete all → import.
 */
const SECRET = `mmi_${"a".repeat(43)}`;
const state = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  ownerId: null as string | null,
}));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  const { services } = await import("@/server/services");
  const { errorResponse } = await import("@/server/auth/requireUser");
  const { createRateLimiter } = await import("@/server/auth/rateLimit");
  const { API_KEY_SCOPES } = await import("@/lib/types/apiKeys");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.userId
          ? { ok: true, userId: state.userId, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      keys: {
        authenticate: async (secret: string) =>
          secret === `mmi_${"a".repeat(43)}` && state.userId
            ? {
                keyId: "key-1",
                name: "manager-agent",
                userId: state.userId,
                scopes: [...API_KEY_SCOPES],
                source: "claude" as const,
              }
            : null,
        limiter: createRateLimiter({ limit: 10_000, windowMs: 60_000 }),
      },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});
vi.mock("@/server/api/dailyPurge", () => ({ schedulePurge: vi.fn() }));
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Method = (typeof METHODS)[number];
type Handler = (request: Request, context: { params: Promise<unknown> }) => Promise<Response>;

const ROOT = join(process.cwd(), "app/api/v1");

/** Every `route.ts` under `app/api/v1` except the catch-all, as `{ path, file }`. */
function routeFiles(dir = ROOT): { path: string; file: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "[...path]" ? [] : routeFiles(full);
    if (entry.name !== "route.ts") return [];
    const segments = relative(ROOT, dir).split(sep).filter(Boolean);
    const path = ["/api/v1", ...segments.map((s) => s.replace(/^\[(\w+)\]$/, "{$1}"))].join("/");
    return [{ path, file: full }];
  });
}

/** The endpoint table of `docs/API.md`: method, path without query, access. */
function documented(): { method: Method; path: string; access: string }[] {
  const text = readFileSync(join(process.cwd(), "docs/API.md"), "utf8");
  const table = text.slice(text.indexOf("## Endpoints"), text.indexOf("\n\n", text.indexOf("| -")));
  return table
    .split("\n")
    .filter((line) => /^\| `[A-Z]+`/.test(line))
    .map((line) => {
      const [, method, path, access] = line.split("|").map((cell) => cell.trim());
      return {
        method: method.replaceAll("`", "") as Method,
        path: path.replaceAll("`", "").split("?")[0],
        access,
      };
    });
}

const key = (method: string, path: string) => `${method} ${path}`;

type Endpoint = { method: Method; path: string; access: string; handler: Handler };
const endpoints: Endpoint[] = [];

let close: () => Promise<void>;

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  close = test.close;

  const docs = documented();
  const access = new Map(docs.map((d) => [key(d.method, d.path), d.access]));
  for (const { path, file } of routeFiles()) {
    const routeModule = (await import(file)) as Partial<Record<Method, Handler>>;
    for (const method of METHODS) {
      const handler = routeModule[method];
      if (handler) {
        endpoints.push({
          method,
          path,
          access: access.get(key(method, path)) ?? "undocumented",
          handler,
        });
      }
    }
  }
});
afterAll(() => close());
beforeEach(async () => {
  state.userId = await createTestUser(state.db as Database);
  state.ownerId = null;
});

/** Calls an endpoint with fake ids and an empty JSON body — enough for the auth layer. */
function call(endpoint: Endpoint, headers: Record<string, string> = {}) {
  const id = crypto.randomUUID();
  const url = `http://localhost${endpoint.path.replaceAll("{id}", id)}`;
  const hasBody = ["POST", "PUT", "PATCH"].includes(endpoint.method);
  return endpoint.handler(
    new Request(url, {
      method: endpoint.method,
      headers: { "Content-Type": "application/json", ...headers },
      body: hasBody ? "{}" : undefined,
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("docs/API.md ↔ route files (#310)", () => {
  it("documents every exported method and nothing that doesn't exist", () => {
    const inCode = endpoints.map((e) => key(e.method, e.path)).sort();
    const inDocs = [...new Set(documented().map((d) => key(d.method, d.path)))].sort();
    expect(inCode).toEqual(inDocs);
    expect(endpoints.length).toBeGreaterThan(40);
  });

  it("uses only the documented access levels", () => {
    const levels = new Set(endpoints.map((e) => e.access));
    for (const level of levels) {
      expect(["read", "write", "delete", "session", "health:read", "dashboard:write"]).toContain(
        level,
      );
    }
  });
});

describe("access on every endpoint (#310, #315)", () => {
  it("answers 401 without a session or key", async () => {
    state.userId = null;
    for (const endpoint of endpoints) {
      const response = await call(endpoint);
      expect(response.status, key(endpoint.method, endpoint.path)).toBe(401);
      expect((await response.json()).error.code).toBe("unauthorized");
    }
  });

  it("refuses delete and session routes to a key with every scope (403), lets it through elsewhere", async () => {
    state.ownerId = state.userId;
    const auth = { Authorization: `Bearer ${SECRET}` };
    for (const endpoint of endpoints) {
      const response = await call(endpoint, auth);
      const name = `${key(endpoint.method, endpoint.path)} (${endpoint.access})`;
      if (endpoint.access === "delete" || endpoint.access === "session") {
        expect(response.status, name).toBe(403);
        expect((await response.json()).error.code, name).toBe("forbidden");
      } else {
        expect([401, 403], name).not.toContain(response.status);
        expect(response.status, name).toBeLessThan(500);
      }
      expect(response.headers.get("Cache-Control"), name).toBe("no-store");
    }
  });

  it("never answers 500 for a session with fake ids and an empty body", async () => {
    state.ownerId = state.userId;
    await services({
      db: state.db as Database,
      userId: state.userId!,
      source: "ui",
    }).updateSettings({ timeZone: "Europe/Berlin" });
    for (const endpoint of endpoints) {
      // Delete-all with a fake id would still need its confirm value — this call has none.
      const response = await call(endpoint);
      expect(response.status, key(endpoint.method, endpoint.path)).toBeLessThan(500);
    }
  });
});

describe("one session through the whole API (#310)", () => {
  const BASE = "http://localhost/api/v1";
  const route = (path: string, method: Method) => {
    const endpoint = endpoints.find((e) => e.path === path && e.method === method);
    if (!endpoint) throw new Error(`no ${method} ${path}`);
    return endpoint.handler;
  };
  async function send(method: Method, path: string, body?: unknown, query = "", id?: string) {
    const url = `${BASE}${path.replace("/api/v1", "").replace("{id}", id ?? "")}${query}`;
    const response = await route(path, method)(
      new Request(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    );
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : null, text };
  }

  it("settings → labels → tasks → series → feed → backup → delete all → import", async () => {
    const start = new Date(Date.now() - 1000).toISOString();

    expect((await send("PATCH", "/api/v1/settings", { timeZone: "Europe/Berlin" })).status).toBe(
      200,
    );

    const label = await send("POST", "/api/v1/labels", { name: "errands", color: "#fa8880" });
    expect(label.status).toBe(201);
    const labelId = label.json.data.id;

    const task = await send("POST", "/api/v1/tasks", { title: "Call mom", labelIds: [labelId] });
    expect(task.status).toBe(201);
    const done = await send(
      "PATCH",
      "/api/v1/tasks/{id}",
      { status: "done" },
      "",
      task.json.data.id,
    );
    expect(done.json.data.status).toBe("done");

    const series = await send("POST", "/api/v1/series", {
      title: "Gym",
      recurrence: { frequency: "weekly", interval: 1, daysOfWeek: [1, 3, 5] },
      startDate: new Date(Date.UTC(2026, 0, 1, 6)).toISOString(),
      labelIds: [labelId],
    });
    expect(series.status).toBe(201);

    const usage = await send("GET", "/api/v1/labels/{id}/usage", undefined, "", labelId);
    expect(usage.json.data.taskCount).toBeGreaterThan(1);

    const feed = await send("GET", "/api/v1/tasks", undefined, `?updatedSince=${start}`);
    expect(feed.status).toBe(200);
    expect(feed.json.data.items.length).toBeGreaterThan(1);
    expect(feed.json.meta.cursor).toEqual(expect.any(String));

    const counts = (await send("GET", "/api/v1/data")).json.data;
    expect(counts).toMatchObject({ taskSeries: 1, labels: 1 });

    const file = await send("GET", "/api/v1/backup");
    expect(file.status).toBe(200);

    expect(
      (await send("DELETE", "/api/v1/data", undefined, "?confirm=delete-all-data")).status,
    ).toBe(204);
    expect((await send("GET", "/api/v1/data")).json.data).toEqual({
      tasks: 0,
      taskSeries: 0,
      labels: 0,
      dashboardEntries: 0,
      dashboardItems: 0,
    });
    expect((await send("GET", "/api/v1/settings")).json.data.timeZone).toBe("Europe/Berlin");

    const restored = await send("PUT", "/api/v1/backup", JSON.parse(file.text));
    expect(restored.status).toBe(200);
    expect(restored.json.data).toEqual(counts);

    // Import and delete all leave no tombstones: an older cursor is refused (#412), the full
    // list has the imported rows with fresh ids.
    const refused = await send("GET", "/api/v1/tasks", undefined, `?updatedSince=${start}`);
    expect(refused.status).toBe(410);
    expect(refused.json.error.code).toBe("cursor_too_old");
    const after = await send("GET", "/api/v1/tasks");
    const ids = after.json.data.map((t: { id: string }) => t.id);
    expect(ids).not.toContain(task.json.data.id);
    expect(ids.length).toBe(counts.tasks);
    const titles = after.json.data.map((t: { title: string }) => t.title);
    expect(titles).toContain("Call mom");
  });
});
