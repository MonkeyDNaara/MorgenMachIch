import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newTask } from "@/server/test/fixtures";

/**
 * The real label routes (#457) against PGlite, with a fake session — like the settings
 * route test. One file for all four route modules, so they share one database.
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

const list = await import("@/app/api/v1/labels/route");
const one = await import("@/app/api/v1/labels/[id]/route");
const usage = await import("@/app/api/v1/labels/[id]/usage/route");
const ensure = await import("@/app/api/v1/labels/ensure/route");

const BASE = "http://localhost/api/v1/labels";
const [RED, BLUE] = LABEL_COLOR_HEXES;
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

async function createLabel(name: string, color: string = RED) {
  const response = await list.POST(send("POST", BASE, { name, color }), noParams);
  expect(response.status).toBe(201);
  return (await response.json()).data as { id: string; name: string; color: string };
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

describe("auth (#457)", () => {
  it("answers 401 on every route without a session", async () => {
    state.userId = null;
    const id = crypto.randomUUID();
    const responses = await Promise.all([
      list.GET(new Request(BASE), noParams),
      list.POST(send("POST", BASE, { name: "x", color: RED }), noParams),
      one.GET(new Request(`${BASE}/${id}`), withId(id)),
      one.PATCH(send("PATCH", `${BASE}/${id}`, {}), withId(id)),
      one.DELETE(new Request(`${BASE}/${id}`, { method: "DELETE" }), withId(id)),
      usage.GET(new Request(`${BASE}/${id}/usage`), withId(id)),
      ensure.POST(send("POST", `${BASE}/ensure`, { names: ["x"] }), noParams),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
  });
});

describe("GET / POST /api/v1/labels", () => {
  it("creates labels (201 + Location) and lists them oldest first", async () => {
    const response = await list.POST(send("POST", BASE, { name: "work", color: RED }), noParams);
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(response.headers.get("Location")).toBe(`/api/v1/labels/${data.id}`);
    expect(data).toMatchObject({ name: "work", color: RED });
    await createLabel("home", BLUE);

    const all = await (await list.GET(new Request(BASE), noParams)).json();
    expect(all.data.map((l: { name: string }) => l.name)).toEqual(["work", "home"]);
    expect(all.meta).toBeUndefined();
  });

  it("refuses a duplicate name (as a #tag matches) with the path name", async () => {
    await createLabel("Deep work");
    const response = await list.POST(
      send("POST", BASE, { name: "deep-work", color: BLUE }),
      noParams,
    );
    expect(response.status).toBe(422);
    const { error } = await response.json();
    expect(error.code).toBe("validation");
    expect(error.details.issues[0].path).toBe("name");
  });

  it("refuses a color outside the palette and fields the server owns", async () => {
    const badColor = await list.POST(send("POST", BASE, { name: "x", color: "#123456" }), noParams);
    expect(badColor.status).toBe(422);
    expect((await badColor.json()).error.details.issues[0].path).toBe("color");
    const owned = await list.POST(
      send("POST", BASE, { name: "x", color: RED, source: "claude" }),
      noParams,
    );
    expect(owned.status).toBe(422);
  });

  it("returns the changes feed with ?updatedSince= in the agreed shape", async () => {
    const before = new Date(Date.now() - 60_000).toISOString();
    const kept = await createLabel("kept");
    const gone = await createLabel("gone");
    await one.DELETE(new Request(`${BASE}/${gone.id}`, { method: "DELETE" }), withId(gone.id));

    const started = Date.now();
    const response = await list.GET(
      new Request(`${BASE}?updatedSince=${encodeURIComponent(before)}`),
      noParams,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.items.map((l: { id: string }) => l.id)).toEqual([kept.id]);
    expect(body.data.deleted).toEqual([{ id: gone.id, deletedAt: expect.any(String) }]);
    // The cursor comes from the server clock, 5 s before the request.
    const cursor = Date.parse(body.meta.cursor);
    expect(cursor).toBeLessThanOrEqual(started);
    expect(cursor).toBeGreaterThan(started - 10_000);

    const later = await list.GET(
      new Request(
        `${BASE}?updatedSince=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`,
      ),
      noParams,
    );
    expect((await later.json()).data).toEqual({ items: [], deleted: [] });
  });

  it("refuses a bad, repeated or unknown query parameter with its path", async () => {
    const cases: [string, string][] = [
      ["?updatedSince=yesterday", "updatedSince"],
      ["?updatedSince=2026-11-27T10:00:00", "updatedSince"],
      ["?updatedSince=2026-11-27T10:00:00Z&updatedSince=2026-11-28T10:00:00Z", "updatedSince"],
      ["?since=2026-11-27T10:00:00Z", "since"],
    ];
    for (const [query, path] of cases) {
      const response = await list.GET(new Request(`${BASE}${query}`), noParams);
      expect(response.status, query).toBe(422);
      expect((await response.json()).error.details.issues[0].path, query).toBe(path);
    }
  });
});

describe("GET / PATCH / DELETE /api/v1/labels/{id}", () => {
  it("reads, renames and recolors a label", async () => {
    const label = await createLabel("wrok");
    const read = await one.GET(new Request(`${BASE}/${label.id}`), withId(label.id));
    expect((await read.json()).data).toEqual(label);

    const patched = await one.PATCH(
      send("PATCH", `${BASE}/${label.id}`, { name: "work", color: BLUE }),
      withId(label.id),
    );
    expect(patched.status).toBe(200);
    expect((await patched.json()).data).toMatchObject({ id: label.id, name: "work", color: BLUE });
  });

  it("refuses a rename onto another label's name with the path name", async () => {
    await createLabel("home");
    const label = await createLabel("work");
    const response = await one.PATCH(
      send("PATCH", `${BASE}/${label.id}`, { name: "Home" }),
      withId(label.id),
    );
    expect(response.status).toBe(422);
    expect((await response.json()).error.details.issues[0].path).toBe("name");
  });

  it("deletes a label (204), then answers 404", async () => {
    const label = await createLabel("old");
    const response = await one.DELETE(
      new Request(`${BASE}/${label.id}`, { method: "DELETE" }),
      withId(label.id),
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect((await one.GET(new Request(`${BASE}/${label.id}`), withId(label.id))).status).toBe(404);
    expect(
      (await one.DELETE(new Request(`${BASE}/${label.id}`, { method: "DELETE" }), withId(label.id)))
        .status,
    ).toBe(404);
  });

  it("answers 404 for another user's label and for a malformed id", async () => {
    const foreign = await createLabel("theirs");
    state.userId = await createTestUser(state.db as Database, "Other user");
    for (const id of [foreign.id, "not-a-uuid"]) {
      expect((await one.GET(new Request(`${BASE}/${id}`), withId(id))).status, id).toBe(404);
      expect(
        (await one.PATCH(send("PATCH", `${BASE}/${id}`, { name: "mine" }), withId(id))).status,
        id,
      ).toBe(404);
      expect(
        (await one.DELETE(new Request(`${BASE}/${id}`, { method: "DELETE" }), withId(id))).status,
        id,
      ).toBe(404);
      expect((await usage.GET(new Request(`${BASE}/${id}/usage`), withId(id))).status, id).toBe(
        404,
      );
    }
    const { error } = await (
      await one.GET(new Request(`${BASE}/${foreign.id}`), withId(foreign.id))
    ).json();
    expect(error.code).toBe("not_found");
  });
});

describe("GET /api/v1/labels/{id}/usage", () => {
  it("counts the not-deleted tasks that carry the label", async () => {
    const label = await createLabel("work");
    const api = services({
      db: state.db as Database,
      userId: state.userId as string,
      source: "ui",
    });
    const counted = await (
      await usage.GET(new Request(`${BASE}/${label.id}/usage`), withId(label.id))
    ).json();
    expect(counted).toEqual({ data: { taskCount: 0 } });

    const task = (title: string) => newTask({ title, labelIds: [label.id] });
    await api.createTask(task("a"));
    const gone = await api.createTask(task("b"));
    await api.createTask(task("c"));
    await api.deleteTask(gone.id);
    const response = await usage.GET(new Request(`${BASE}/${label.id}/usage`), withId(label.id));
    expect(await response.json()).toEqual({ data: { taskCount: 2 } });
  });
});

describe("POST /api/v1/labels/ensure", () => {
  it("returns labels in the order of names and creates only the missing ones", async () => {
    const work = await createLabel("work");
    const first = await ensure.POST(
      send("POST", `${BASE}/ensure`, { names: ["post", "Work", "job-search"] }),
      noParams,
    );
    expect(first.status).toBe(200);
    const { data } = await first.json();
    expect(data.labels.map((l: { name: string }) => l.name)).toEqual([
      "post",
      "work",
      "job-search",
    ]);
    expect(data.labels[1].id).toBe(work.id);
    expect(data.created.map((l: { name: string }) => l.name)).toEqual(["post", "job-search"]);

    const again = await (
      await ensure.POST(send("POST", `${BASE}/ensure`, { names: ["post", "job-search"] }), noParams)
    ).json();
    expect(again.data.created).toEqual([]);
  });

  it("refuses an empty list with the path names", async () => {
    const response = await ensure.POST(send("POST", `${BASE}/ensure`, { names: [] }), noParams);
    expect(response.status).toBe(422);
    expect((await response.json()).error.details.issues[0].path).toBe("names");
  });
});

describe("name length (#656)", () => {
  const name = (length: number) => "x".repeat(length);

  it("takes 100 characters and refuses 101 on create, rename and ensure", async () => {
    const label = await createLabel(name(100));
    const refused = [
      ["name", await list.POST(send("POST", BASE, { name: name(101), color: RED }), noParams)],
      [
        "name",
        await one.PATCH(
          send("PATCH", `${BASE}/${label.id}`, { name: name(101) }),
          withId(label.id),
        ),
      ],
      [
        "names.1",
        await ensure.POST(send("POST", `${BASE}/ensure`, { names: ["ok", name(101)] }), noParams),
      ],
    ] as const;
    for (const [path, response] of refused) {
      expect(response.status).toBe(422);
      expect((await response.json()).error.details.issues).toEqual([
        { path, message: "At most 100 characters" },
      ]);
    }
    const { data } = await (await list.GET(new Request(BASE), noParams)).json();
    expect(data.map((l: { name: string }) => l.name)).toEqual([name(100)]);
  });
});

describe("control characters (#665)", () => {
  it("refuses one in a name on create, rename and ensure, and saves nothing", async () => {
    const label = await createLabel("Work");
    const url = `${BASE}/${label.id}`;
    const refused = [
      ["name", await list.POST(send("POST", BASE, { name: "a\u0001", color: RED }), noParams)],
      ["name", await one.PATCH(send("PATCH", url, { name: "a\u0001" }), withId(label.id))],
      [
        "names.1",
        await ensure.POST(send("POST", `${BASE}/ensure`, { names: ["ok", "a\u0001"] }), noParams),
      ],
    ] as const;
    for (const [path, response] of refused) {
      expect(response.status).toBe(422);
      expect((await response.json()).error.details.issues).toEqual([
        { path, message: "Control characters aren't allowed, except tab and line breaks" },
      ]);
    }
    const { data } = await (await list.GET(new Request(BASE), noParams)).json();
    expect(data.map((l: { name: string }) => l.name)).toEqual(["Work"]);
  });
});
