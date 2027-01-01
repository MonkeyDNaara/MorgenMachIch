import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/server/auth/requireUser";

/**
 * The real `/api/manager/*` routes (#631) with a fake session, a fake env and a mocked `fetch` to
 * n8n — `handle()`, the owner check, the schemas and the error mapping are the production code.
 */
const OWNER = "0b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b";
const OTHER = "1b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b";
const RUN = "2b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b";
const state = vi.hoisted(() => ({
  userId: null as string | null,
  ownerId: null as string | null,
  on: true,
}));

vi.mock("@/server/api/handle", async () => {
  const { createHandler } = await import("@/server/api/handler");
  return {
    handle: createHandler({
      requireUser: async () =>
        state.userId
          ? { ok: true, userId: state.userId, source: "ui" }
          : { ok: false, response: errorResponse(401, "unauthorized", "Sign in to continue.") },
      keys: {
        authenticate: async () => ({
          keyId: "3b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b",
          name: "manager-agent",
          userId: "0b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b",
          scopes: ["read", "write", "health:read", "health:write", "dashboard:write"],
          source: "claude",
        }),
        limiter: { hit: () => ({ allowed: true }) },
      },
      services: (ctx) => ({ ctx }) as never,
    }),
  };
});
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));
vi.mock("@/server/env", () => ({
  getManagerEnv: () =>
    state.on
      ? { MANAGER_API_URL: "https://n8n.example/webhook/manager", MANAGER_API_KEY: "m".repeat(40) }
      : null,
}));

const messages = await import("@/app/api/manager/messages/route");
const runs = await import("@/app/api/manager/runs/[id]/route");
const suggestions = await import("@/app/api/manager/suggestions/route");
const status = await import("@/app/api/manager/status/route");

const none = { params: Promise.resolve({}) };
const run = (id = RUN) => ({ params: Promise.resolve({ id }) });
function request(method: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/manager", {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Every route of the contract. */
const ROUTES: [string, (headers?: Record<string, string>) => Promise<Response>][] = [
  ["POST messages", (h) => messages.POST(request("POST", { text: "Hi" }, h), none)],
  ["GET messages", (h) => messages.GET(request("GET", undefined, h), none)],
  ["DELETE messages", (h) => messages.DELETE(request("DELETE", undefined, h), none)],
  ["GET run", (h) => runs.GET(request("GET", undefined, h), run())],
  ["DELETE run", (h) => runs.DELETE(request("DELETE", undefined, h), run())],
  ["POST suggestions", (h) => suggestions.POST(request("POST", undefined, h), none)],
  ["GET status", (h) => status.GET(request("GET", undefined, h), none)],
];

const n8n = vi.fn();
const answers = (data: unknown) =>
  n8n.mockImplementation(async () => Response.json({ ok: true, data }));
const refuses = (error: string) =>
  n8n.mockImplementation(async () => Response.json({ ok: false, error }));
const sent = () => JSON.parse((n8n.mock.calls.at(-1) as [string, RequestInit])[1].body as string);
const code = async (response: Response) => (await response.json()).error.code;

beforeEach(() => {
  Object.assign(state, { userId: OWNER, ownerId: OWNER, on: true });
  n8n.mockReset();
  vi.stubGlobal("fetch", n8n);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(ROUTES)("/api/manager: %s (#631)", (_, call) => {
  it("is there for the owner's session only", async () => {
    state.userId = null;
    expect((await call()).status).toBe(401);
    state.userId = OTHER;
    const other = await call();
    expect(other.status).toBe(404);
    expect((await other.json()).error.message).toMatch(/no such endpoint/);
    state.userId = OWNER;
    expect((await call({ Authorization: `Bearer mmi_${"a".repeat(43)}` })).status).toBe(403);
    n8n.mockClear();
    state.on = false;
    expect((await call()).status).toBe(404);
    Object.assign(state, { on: true, ownerId: null });
    expect((await call()).status).toBe(404);
    expect(n8n).not.toHaveBeenCalled();
  });

  it("says that the Manager is offline", async () => {
    n8n.mockRejectedValue(new TypeError("fetch failed"));
    const response = await call();
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await code(response)).toBe("manager_offline");
  });
});

describe("/api/manager (#631)", () => {
  it("refuses writes from another site", async () => {
    const writes = ROUTES.filter(([name]) => !name.startsWith("GET"));
    expect(writes).toHaveLength(4);
    for (const [name, call] of writes) {
      const response = await call({ Cookie: "session=1", "Sec-Fetch-Site": "cross-site" });
      expect(response.status, name).toBe(403);
    }
    expect(n8n).not.toHaveBeenCalled();
  });

  const running = { id: RUN, status: "running", text: "Hi", startedAt: "2027-01-01T18:00:00Z" };
  const raw = { ...running, finishedAt: null, answer: null, reason: null };
  const finishedAt = "2027-01-01T18:02:00Z";

  it("starts a run at once and gets its answer later", async () => {
    answers({ id: RUN });
    const response = await messages.POST(request("POST", { text: "  Hi  " }), none);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ data: { id: RUN } });
    expect(sent()).toEqual({ action: "send", text: "Hi" });

    answers(raw);
    expect(await (await runs.GET(request("GET"), run())).json()).toEqual({ data: running });
    answers({ ...raw, status: "answered", finishedAt, answer: "**Three** tasks" });
    expect(await (await runs.GET(request("GET"), run())).json()).toEqual({
      data: { ...running, status: "answered", finishedAt, answer: "**Three** tasks" },
    });
    expect(sent()).toEqual({ action: "run", id: RUN });
    answers({ ...raw, status: "failed", finishedAt, reason: "timeout" });
    expect((await (await runs.GET(request("GET"), run())).json()).data.reason).toBe("timeout");
  });

  it("refuses a second message while one is running", async () => {
    refuses("running");
    for (const response of [
      await messages.POST(request("POST", { text: "Hi" }), none),
      await messages.DELETE(request("DELETE"), none),
      await suggestions.POST(request("POST"), none),
    ]) {
      expect(response.status).toBe(409);
      expect(await code(response)).toBe("conflict");
    }
  });

  it("refuses invalid texts and ids before calling n8n", async () => {
    for (const body of [{}, { text: " " }, { text: "x".repeat(4001) }, { text: "a", role: "b" }]) {
      expect((await messages.POST(request("POST", body), none)).status).toBe(422);
    }
    expect((await runs.GET(request("GET"), run("../status"))).status).toBe(404);
    expect((await runs.DELETE(request("DELETE"), run("1"))).status).toBe(404);
    expect(n8n).not.toHaveBeenCalled();
  });

  it("takes a text of 4,000 characters", async () => {
    answers({ id: RUN });
    const response = await messages.POST(request("POST", { text: "x".repeat(4000) }), none);
    expect(response.status).toBe(202);
  });

  it("cancels, starts a new conversation and asks for suggestions", async () => {
    answers(null);
    expect((await runs.DELETE(request("DELETE"), run())).status).toBe(204);
    expect(sent()).toEqual({ action: "cancel", id: RUN });
    expect((await messages.DELETE(request("DELETE"), none)).status).toBe(204);
    expect(sent()).toEqual({ action: "reset" });
    expect((await suggestions.POST(request("POST"), none)).status).toBe(202);
    expect(sent()).toEqual({ action: "suggest" });
    refuses("not_found");
    expect((await runs.DELETE(request("DELETE"), run())).status).toBe(404);
  });

  it("returns the conversation and the last runs", async () => {
    answers({ runs: [raw] });
    expect(await (await messages.GET(request("GET"), none)).json()).toEqual({
      data: { runs: [running] },
    });
    const last = {
      kind: "check-in",
      startedAt: "2027-01-01T07:00:00Z",
      finishedAt: null,
      ok: null,
    };
    answers({ runs: [last] });
    expect(await (await status.GET(request("GET"), none)).json()).toEqual({
      data: { runs: [last] },
    });
  });

  it("uses none of the user's parallel slots (#609)", async () => {
    n8n.mockReturnValue(new Promise(() => {})); // never answers
    for (let i = 0; i < 4; i++) void status.GET(request("GET"), none);
    await vi.waitFor(() => expect(n8n).toHaveBeenCalledTimes(4));
  });
});
