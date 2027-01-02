import { afterEach, describe, expect, it, vi } from "vitest";
import { ok } from "@/server/api/json";
import type { ApiKeyScope } from "@/lib/types/apiKeys";
import { canAccess, createHandler, type Credential, type HandlerDeps } from "@/server/api/handler";
import { runFullRead } from "@/server/api/readSlot";
import { createRateLimiter } from "@/server/auth/rateLimit";
import { errorResponse } from "@/server/auth/requireUser";
import type { Services } from "@/server/services";
import { NotFoundError } from "@/server/services/errors";

const USER = "0b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b";
const KEY = "1c8e5d3f-6a2b-4d4c-8e9f-8b7a6f5e4d3c";
const SECRET = `mmi_${"a".repeat(43)}`;
const fakeApi = { marker: "api" } as unknown as Services;

afterEach(() => vi.restoreAllMocks());

function setup(auth: Awaited<ReturnType<HandlerDeps["requireUser"]>>) {
  const deps = {
    requireUser: vi.fn(async () => auth),
    services: vi.fn(() => fakeApi),
  };
  return { deps, handle: createHandler(deps) };
}

const signedIn = { ok: true as const, userId: USER, source: "ui" as const };
const noParams = { params: Promise.resolve({}) };

describe("canAccess (#455, #315)", () => {
  const key = (...scopes: ApiKeyScope[]): Credential => ({
    kind: "key",
    keyId: KEY,
    name: "manager-agent",
    scopes,
  });

  it("lets sessions use every route", () => {
    for (const access of ["read", "write", "health:read", "delete", "session"] as const) {
      expect(canAccess({ kind: "session" }, access)).toBe(true);
    }
  });

  it("lets a key use only the routes of its scopes, and never delete or session routes", () => {
    expect(canAccess(key("read"), "read")).toBe(true);
    expect(canAccess(key("read"), "write")).toBe(false);
    expect(canAccess(key("write"), "read")).toBe(false); // no scope implies another
    expect(canAccess(key("read"), "health:read")).toBe(false);
    expect(canAccess(key("health:read"), "health:read")).toBe(true);
    const everything = key("read", "write", "health:read", "health:write", "dashboard:write");
    expect(canAccess(everything, "delete")).toBe(false);
    expect(canAccess(everything, "session")).toBe(false);
  });
});

describe("createHandler (#455)", () => {
  it("builds the services for the session's user and passes the params", async () => {
    const { deps, handle } = setup(signedIn);
    const route = handle<{ id: string }>({ access: "read" }, async ({ api, params }) =>
      ok({ same: api === fakeApi, id: params.id }),
    );
    const response = await route(new Request("http://localhost/api/v1/x/7"), {
      params: Promise.resolve({ id: "7" }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ data: { same: true, id: "7" } });
    expect(deps.services).toHaveBeenCalledWith({ userId: USER, source: "ui" });
  });

  it("returns the session check's 401 and never builds services", async () => {
    const { deps, handle } = setup({
      ok: false,
      response: errorResponse(401, "unauthorized", "Sign in to continue."),
    });
    const fn = vi.fn();
    const response = await handle({ access: "read" }, fn)(
      new Request("http://localhost/api/v1/x"),
      noParams,
    );
    expect(response.status).toBe(401);
    expect(fn).not.toHaveBeenCalled();
    expect(deps.services).not.toHaveBeenCalled();
  });

  it("refuses unsafe writes before the session is read", async () => {
    const { deps, handle } = setup(signedIn);
    const route = handle({ access: "write" }, async () => ok(null));
    const crossSite = await route(
      new Request("http://localhost/api/v1/x", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: "s=1",
          host: "localhost",
          origin: "https://evil.example",
        },
        body: "{}",
      }),
      noParams,
    );
    expect(crossSite.status).toBe(403);
    expect((await crossSite.json()).error.code).toBe("forbidden_origin");
    const form = await route(
      new Request("http://localhost/api/v1/x", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "a=1",
      }),
      noParams,
    );
    expect(form.status).toBe(415);
    expect(deps.requireUser).not.toHaveBeenCalled();
  });

  it("turns thrown errors into the error contract", async () => {
    const { handle } = setup(signedIn);
    const response = await handle({ access: "read" }, async () => {
      throw new NotFoundError("Task", "t9");
    })(new Request("http://localhost/api/v1/x"), noParams);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not_found", message: "Task t9 not found" },
    });
  });

  it("marks a route's own responses no-store too", async () => {
    const { handle } = setup(signedIn);
    const response = await handle({ access: "read" }, async () => Response.json({ x: 1 }))(
      new Request("http://localhost/api/v1/x"),
      noParams,
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("API keys in the handler (#315)", () => {
  function keySetup(scopes: ApiKeyScope[] = ["read"], limit = 120) {
    const deps = {
      requireUser: vi.fn(async () => signedIn),
      keys: {
        authenticate: vi.fn(async (secret: string) =>
          secret === SECRET
            ? { keyId: KEY, name: "manager-agent", userId: USER, scopes, source: "claude" as const }
            : null,
        ),
        limiter: createRateLimiter({ limit, windowMs: 60_000 }),
      },
      services: vi.fn(() => fakeApi),
    };
    return { deps, handle: createHandler(deps) };
  }
  const withKey = (authorization: string, method = "GET") =>
    new Request("http://localhost/api/v1/x", {
      method,
      // A cookie on reads shows the key wins over the session; writes with a cookie from
      // another site are refused by the CSRF check before the key is even looked at.
      headers: {
        authorization,
        "content-type": "application/json",
        ...(method === "GET" ? { cookie: "session=1" } : {}),
      },
      body: method === "GET" ? undefined : "{}",
    });

  it("a valid key runs as its user with its source, never as the cookie session", async () => {
    const { deps, handle } = keySetup();
    const response = await handle({ access: "read" }, async () => ok(true))(
      withKey(`Bearer ${SECRET}`),
      noParams,
    );
    expect(response.status).toBe(200);
    expect(deps.requireUser).not.toHaveBeenCalled();
    expect(deps.services).toHaveBeenCalledWith({ userId: USER, source: "claude" });
  });

  it("an unknown, revoked, expired or malformed key is a 401 without falling back to the session", async () => {
    const { deps, handle } = keySetup();
    const fn = vi.fn();
    for (const header of [`Bearer mmi_${"b".repeat(43)}`, "Bearer nope", "Basic abc", "Bearer"]) {
      const response = await handle({ access: "read" }, fn)(withKey(header), noParams);
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe("unauthorized");
    }
    expect(fn).not.toHaveBeenCalled();
    expect(deps.requireUser).not.toHaveBeenCalled();
  });

  it("without a key check wired in, every key is refused", async () => {
    const handle = createHandler({ requireUser: async () => signedIn, services: () => fakeApi });
    const response = await handle({ access: "read" }, async () => ok(true))(
      withKey(`Bearer ${SECRET}`),
      noParams,
    );
    expect(response.status).toBe(401);
  });

  it("a key without the route's scope gets 403 and the route never runs", async () => {
    const { handle } = keySetup(["read"]);
    const fn = vi.fn();
    const response = await handle({ access: "write" }, fn)(
      withKey(`Bearer ${SECRET}`, "POST"),
      noParams,
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden");
    expect(fn).not.toHaveBeenCalled();
  });

  it("the 121st request in a minute gets 429 with Retry-After", async () => {
    const { handle } = keySetup(["read"], 120);
    const route = handle({ access: "read" }, async () => ok(true));
    for (let i = 0; i < 120; i++) {
      expect((await route(withKey(`Bearer ${SECRET}`), noParams)).status).toBe(200);
    }
    const limited = await route(withKey(`Bearer ${SECRET}`), noParams);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await limited.json()).error.code).toBe("rate_limited");
  });
});

describe("parallel requests per user (#609)", () => {
  const OTHER = "2d9f6e40-7b3c-4e5d-9f0a-9c8b7a6f5e4d";
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** `handle()` for whoever `user.id` names, and a route that runs until the test releases it. */
  function parallelSetup() {
    const user = { id: USER };
    const handle = createHandler({
      requireUser: async () => ({ ok: true, userId: user.id, source: "ui" }),
      keys: {
        authenticate: async () => ({
          keyId: KEY,
          name: "manager-agent",
          userId: USER,
          scopes: ["read"],
          source: "claude",
        }),
        limiter: createRateLimiter({ limit: 120, windowMs: 60_000 }),
      },
      services: () => fakeApi,
    });
    const releases: (() => void)[] = [];
    const stats = { started: 0, running: 0, most: 0 };
    const fn = async () => {
      stats.started++;
      stats.most = Math.max(stats.most, ++stats.running);
      await new Promise<void>((resolve) => releases.push(resolve));
      stats.running--;
      return ok(true);
    };
    const send = (
      route: ReturnType<typeof handle<Record<string, never>>>,
      headers: Record<string, string> = {},
    ) => route(new Request("http://localhost/api/v1/x", { headers }), noParams);
    /** Ends running requests until none is left. */
    const releaseAll = async () => {
      while (releases.length > 0) {
        releases.shift()!();
        await settle();
      }
    };
    return { user, handle, fn, stats, send, releaseAll };
  }

  it("runs at most 3 of 20 requests at a time and answers all of them", async () => {
    const { handle, fn, stats, send, releaseAll } = parallelSetup();
    const route = handle({ access: "read" }, fn);
    const responses = Promise.all(Array.from({ length: 20 }, () => send(route)));
    await settle();
    expect(stats.started).toBe(3);
    await releaseAll();
    expect((await responses).map(({ status }) => status)).toEqual(Array(20).fill(200));
    expect(stats.most).toBe(3);
  });

  it("counts all routes, the session and API keys together", async () => {
    const { handle, fn, stats, send, releaseAll } = parallelSetup();
    const first = handle({ access: "read" }, fn);
    const second = handle({ access: "read" }, fn);
    const key = { authorization: `Bearer ${SECRET}` };
    const responses = Promise.all([send(first), send(second), send(first, key), send(second, key)]);
    await settle();
    expect(stats.started).toBe(3);
    await releaseAll();
    await responses;
  });

  it("answers another user while 3 requests of one user are blocked", async () => {
    const { user, handle, fn, send, releaseAll } = parallelSetup();
    const blocked = Promise.all(
      Array.from({ length: 4 }, () => send(handle({ access: "read" }, fn))),
    );
    await settle();
    user.id = OTHER;
    const other = await send(handle({ access: "read" }, async () => ok("other")));
    expect(other.status).toBe(200);
    await releaseAll();
    await blocked;
  });

  it("starts the next waiting request when a running one fails", async () => {
    const { handle, fn, stats, send, releaseAll } = parallelSetup();
    let fail!: (error: Error) => void;
    const failing = send(
      handle({ access: "read" }, () => new Promise<Response>((_, reject) => (fail = reject))),
    );
    const route = handle({ access: "read" }, fn);
    const others = Promise.all([send(route), send(route), send(route)]);
    await settle();
    expect(stats.started).toBe(2);
    fail(new NotFoundError("Task", "t9"));
    expect((await failing).status).toBe(404);
    await settle();
    expect(stats.started).toBe(3);
    await releaseAll();
    await others;
  });

  it("refuses the next request with 429 while 50 are waiting, without running it", async () => {
    const { handle, fn, send, releaseAll } = parallelSetup();
    const route = handle({ access: "read" }, fn);
    const accepted = Promise.all(Array.from({ length: 53 }, () => send(route)));
    await settle();
    const refusedFn = vi.fn();
    const refused = await send(handle({ access: "read" }, refusedFn));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await refused.json()).error.code).toBe("rate_limited");
    expect(refusedFn).not.toHaveBeenCalled();
    await releaseAll();
    expect((await accepted).every(({ status }) => status === 200)).toBe(true);
  });

  it("a refused credential takes no slot", async () => {
    const { handle, fn, stats, send, releaseAll } = parallelSetup();
    const key = { authorization: `Bearer ${SECRET}` };
    for (let i = 0; i < 4; i++) {
      expect((await send(handle({ access: "write" }, vi.fn()), key)).status).toBe(403);
    }
    const allowed = send(handle({ access: "read" }, fn));
    await settle();
    expect(stats.started).toBe(1);
    await releaseAll();
    await allowed;
  });

  it("a route without a slot neither waits nor holds up the user's other requests", async () => {
    const { handle, fn, stats, send, releaseAll } = parallelSetup();
    const slow = handle({ access: "session", parallelLimit: false }, fn);
    const route = handle({ access: "read" }, fn);
    const responses = Promise.all([
      ...Array.from({ length: 4 }, () => send(slow)),
      ...Array.from({ length: 3 }, () => send(route)),
    ]);
    await settle();
    expect(stats.started).toBe(7);
    await releaseAll();
    await responses;
  });

  const large = async () => ok("x".repeat(100_000));

  it("counts a large answer until it is sent, in the order of the waiting requests (#665)", async () => {
    const { user, handle, fn, stats, send, releaseAll } = parallelSetup();
    const sending = [];
    for (let i = 0; i < 3; i++) sending.push(await send(handle({ access: "read" }, large)));
    const order: number[] = [];
    const waiting = [1, 2].map((n) =>
      send(
        handle({ access: "read" }, async () => {
          order.push(n);
          return fn();
        }),
      ),
    );
    await settle();
    expect(order).toEqual([]);

    user.id = OTHER;
    expect((await send(handle({ access: "read" }, large))).status).toBe(200);

    expect((await sending[0].json()).data).toHaveLength(100_000);
    await settle();
    expect(order).toEqual([1]);
    await sending[1].body!.cancel();
    await settle();
    expect(order).toEqual([1, 2]);
    expect(stats.started).toBe(2);
    await releaseAll();
    await Promise.all(waiting);
  });

  it("counts small answers only while they are made, and large ones to HEAD requests (#665)", async () => {
    const { handle, send } = parallelSetup();
    const head = new Request("http://localhost/api/v1/x", { method: "HEAD" });
    for (let i = 0; i < 4; i++) {
      await send(handle({ access: "read" }, async () => ok(true)));
      await handle({ access: "read" }, large)(head, noParams);
    }
    expect((await send(handle({ access: "read" }, async () => ok(true)))).status).toBe(200);
  });

  it("counts a large error answer too (#665)", async () => {
    const { handle, send } = parallelSetup();
    const failing = handle({ access: "read" }, async () => {
      throw new NotFoundError("Task", "x".repeat(100_000));
    });
    const sending = [await send(failing), await send(failing), await send(failing)];
    expect(sending[0].status).toBe(404);
    const next = vi.fn(async () => ok(true));
    const waiting = send(handle({ access: "read" }, next));
    await settle();
    expect(next).not.toHaveBeenCalled();
    await sending[0].text();
    expect((await waiting).status).toBe(200);
  });

  it("a slow client of a complete read doesn't hold up those of others (#665)", async () => {
    const { user, handle, send } = parallelSetup();
    const route = handle({ access: "read" }, () => runFullRead(large));
    const unread = [await send(route), await send(route), await send(route)];
    user.id = OTHER;
    expect((await (await send(route)).json()).data).toHaveLength(100_000);
    await Promise.all(unread.map(({ body }) => body!.cancel()));
  });

  it("a route without a slot answers with the route's own response (#665)", async () => {
    const { handle, send } = parallelSetup();
    const response = ok("x".repeat(100_000));
    const route = handle({ access: "session", parallelLimit: false }, async () => response);
    for (let i = 0; i < 4; i++) expect(await send(route)).toBe(response);
  });
});
