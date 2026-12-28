import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";

/**
 * The real exercise routes (#508) against PGlite, with a fake session and a fake owner id —
 * like the label route test. One file for all three route modules, so they share one database.
 */
const state = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  ownerId: null as string | null,
}));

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
vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const list = await import("@/app/api/v1/exercises/route");
const one = await import("@/app/api/v1/exercises/[id]/route");
const ensure = await import("@/app/api/v1/exercises/ensure/route");
const unknown = await import("@/app/api/v1/[...path]/route");

const BASE = "http://localhost/api/v1/exercises";
const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

let close: () => Promise<void>;

function send(method: string, url: string, body?: unknown, headers: HeadersInit = {}) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createExercise(name: string) {
  const response = await list.POST(send("POST", BASE, { name }), noParams);
  expect(response.status).toBe(201);
  return (await response.json()).data as { id: string; name: string; kind: string };
}

/** Every route once, for the access tests. */
function everyRoute(id: string) {
  return [
    list.GET(new Request(BASE), noParams),
    list.POST(send("POST", BASE, { name: "Squat" }), noParams),
    one.GET(new Request(`${BASE}/${id}`), withId(id)),
    one.PATCH(send("PATCH", `${BASE}/${id}`, { name: "Row" }), withId(id)),
    one.DELETE(send("DELETE", `${BASE}/${id}`), withId(id)),
    ensure.POST(send("POST", `${BASE}/ensure`, { names: ["Squat"] }), noParams),
  ];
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
  state.ownerId = state.userId;
});

describe("owner gate (#508)", () => {
  it("answers another signed-in user on every route exactly like an unknown path", async () => {
    const mine = await createExercise("Goblet squat");
    const expected = await (await unknown.GET()).json();
    state.userId = await createTestUser(state.db as Database, "Stranger");
    for (const response of await Promise.all(everyRoute(mine.id))) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(expected);
    }
  });

  it("answers 404 for everyone, the owner too, while no owner is configured", async () => {
    state.ownerId = null;
    for (const response of await Promise.all(everyRoute(crypto.randomUUID()))) {
      expect(response.status).toBe(404);
    }
  });

  it("checks the owner before the query and the body, so strangers learn nothing from a 422", async () => {
    state.userId = await createTestUser(state.db as Database, "Stranger");
    const badQuery = await list.GET(new Request(`${BASE}?nope=1`), noParams);
    const badBody = await list.POST(send("POST", BASE, { name: "" }), noParams);
    expect([badQuery.status, badBody.status]).toEqual([404, 404]);
  });

  it("answers 401 on every route without a session", async () => {
    state.userId = null;
    for (const response of await Promise.all(everyRoute(crypto.randomUUID()))) {
      expect(response.status).toBe(401);
    }
  });

  it("refuses a cross-site write with a session cookie with 403", async () => {
    const response = await list.POST(
      send(
        "POST",
        BASE,
        { name: "Squat" },
        { cookie: "s=1", host: "localhost", origin: "https://evil.example" },
      ),
      noParams,
    );
    expect(response.status).toBe(403);
  });
});

describe("exercises for the owner (#508)", () => {
  it("creates (201 + Location), lists, reads, renames and deletes", async () => {
    const response = await list.POST(send("POST", BASE, { name: " Goblet squat " }), noParams);
    expect(response.status).toBe(201);
    const { data: created } = await response.json();
    expect(created).toMatchObject({ name: "Goblet squat", kind: "strength" });
    expect(response.headers.get("Location")).toBe(`/api/v1/exercises/${created.id}`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    expect((await (await list.GET(new Request(BASE), noParams)).json()).data).toEqual([created]);
    const read = await one.GET(new Request(`${BASE}/${created.id}`), withId(created.id));
    expect((await read.json()).data).toEqual(created);

    const renamed = await one.PATCH(
      send("PATCH", `${BASE}/${created.id}`, { name: "Front squat", kind: "strength" }),
      withId(created.id),
    );
    expect((await renamed.json()).data.name).toBe("Front squat");

    const deleted = await one.DELETE(send("DELETE", `${BASE}/${created.id}`), withId(created.id));
    expect(deleted.status).toBe(204);
    expect((await one.GET(new Request(`${BASE}/${created.id}`), withId(created.id))).status).toBe(
      404,
    );
  });

  it("refuses a duplicate name with 422 and the path name", async () => {
    await createExercise("Push-ups");
    const response = await list.POST(send("POST", BASE, { name: "pushups" }), noParams);
    expect(response.status).toBe(422);
    expect((await response.json()).error.details.issues[0].path).toBe("name");
  });

  it("refuses unknown body fields, an empty patch and an unknown kind", async () => {
    const mine = await createExercise("Row");
    const extra = await list.POST(send("POST", BASE, { name: "Squat", userId: "x" }), noParams);
    const empty = await one.PATCH(send("PATCH", `${BASE}/${mine.id}`, {}), withId(mine.id));
    const kind = await one.PATCH(
      send("PATCH", `${BASE}/${mine.id}`, { kind: "yoga" }),
      withId(mine.id),
    );
    expect([extra.status, empty.status, kind.status]).toEqual([422, 422, 422]);
  });

  it("refuses an unknown query parameter with its path, also on id routes", async () => {
    const mine = await createExercise("Row");
    const listed = await list.GET(new Request(`${BASE}?sort=name`), noParams);
    const single = await one.GET(new Request(`${BASE}/${mine.id}?x=1`), withId(mine.id));
    expect(listed.status).toBe(422);
    expect((await listed.json()).error.details.issues[0].path).toBe("sort");
    expect(single.status).toBe(422);
  });

  it("serves the changes feed with a cursor", async () => {
    const mine = await createExercise("Row");
    const response = await list.GET(
      new Request(`${BASE}?updatedSince=2026-01-01T00:00:00Z`),
      noParams,
    );
    const body = await response.json();
    expect(body.data.items.map((e: { id: string }) => e.id)).toEqual([mine.id]);
    expect(body.data.deleted).toEqual([]);
    expect(typeof body.meta.cursor).toBe("string");
  });

  it("ensure creates only the missing ones, with the given kind, 1–50 names", async () => {
    await createExercise("Goblet squat");
    const response = await ensure.POST(
      send("POST", `${BASE}/ensure`, { names: ["goblet squat", "Burpees"], kind: "bodyweight" }),
      noParams,
    );
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.exercises.map((e: { name: string }) => e.name)).toEqual([
      "Goblet squat",
      "Burpees",
    ]);
    expect(data.created.map((e: { kind: string }) => e.kind)).toEqual(["bodyweight"]);

    const none = await ensure.POST(send("POST", `${BASE}/ensure`, { names: [] }), noParams);
    const tooMany = await ensure.POST(
      send("POST", `${BASE}/ensure`, { names: Array.from({ length: 51 }, (_, i) => `E${i}`) }),
      noParams,
    );
    expect([none.status, tooMany.status]).toEqual([422, 422]);
  });

  it("an unknown or malformed id is 404", async () => {
    for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
      expect((await one.GET(new Request(`${BASE}/${id}`), withId(id))).status).toBe(404);
      expect((await one.DELETE(send("DELETE", `${BASE}/${id}`), withId(id))).status).toBe(404);
    }
  });
});
