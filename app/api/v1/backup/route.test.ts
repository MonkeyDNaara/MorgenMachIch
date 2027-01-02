import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleData } from "@/server/test/sampleData";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import { BACKUP_APP_NAME, BACKUP_VERSION, buildBackup, serializeBackup } from "@/lib/domain/backup";
import { makeSeries } from "@/lib/test/factories";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import type { Database } from "@/server/db/types";
import { services } from "@/server/services";
import { importSlot, runImport } from "@/server/api/importSlot";
import { FULL_READ_LIMIT_MS, MAX_FULL_READS } from "@/server/api/readSlot";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newTask } from "@/server/test/fixtures";
import { holdReads, isWaiting } from "@/server/test/readSlots";

/**
 * The real backup and data routes (#460) against PGlite, with a fake session and a fake
 * API key (scopes `read` + `write`) of the same user — one file for both route modules.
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
                scopes: ["read", "write"],
                source: "claude" as const,
              }
            : null,
        limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      },
      services: (ctx) => services({ db: state.db as Database, ...ctx }),
    }),
  };
});

vi.mock("@/server/auth/isOwner", () => ({ getOwnerId: () => state.ownerId }));

const backupRoute = await import("@/app/api/v1/backup/route");
const dataRoute = await import("@/app/api/v1/data/route");

const BACKUP = "http://localhost/api/v1/backup";
const DATA = "http://localhost/api/v1/data";
const NO_DATA = { tasks: 0, taskSeries: 0, labels: 0, dashboardEntries: 0, dashboardItems: 0 };
const noParams = { params: Promise.resolve({}) };
const now = new Date();

let close: () => Promise<void>;

const api = () => services({ db: state.db as Database, userId: state.userId!, source: "ui" });

async function newUser() {
  state.userId = await createTestUser(state.db as Database);
  await api().updateSettings({ timeZone: "Europe/Berlin" });
  return state.userId;
}

const sampleFile = () =>
  serializeBackup(
    buildBackup(
      {
        ...buildSampleData(now),
        settings: { ...DEFAULT_APP_SETTINGS, statsSince: "2026-09-01T00:00:00.000Z" },
      },
      now,
    ),
  );

const exportFile = (headers: Record<string, string> = {}) =>
  backupRoute.GET(new Request(BACKUP, { headers }), noParams);
const importFile = (body: BodyInit, headers: Record<string, string> = {}) =>
  backupRoute.PUT(
    new Request(BACKUP, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    }),
    noParams,
  );
const countsOf = (headers: Record<string, string> = {}) =>
  dataRoute.GET(new Request(DATA, { headers }), noParams);
const deleteAll = (query = "", headers: Record<string, string> = {}) =>
  dataRoute.DELETE(new Request(`${DATA}${query}`, { method: "DELETE", headers }), noParams);

async function counts() {
  const response = await countsOf();
  expect(response.status).toBe(200);
  return (await response.json()).data as { tasks: number; taskSeries: number; labels: number };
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
  await newUser();
});

describe("auth (#460)", () => {
  it("answers 401 on every route without a session", async () => {
    state.userId = null;
    const responses = await Promise.all([
      exportFile(),
      importFile(sampleFile()),
      countsOf(),
      deleteAll("?confirm=delete-all-data"),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401]);
  });

  it("lets a read key export and count, never import or delete (403)", async () => {
    await importFile(sampleFile());
    const before = await counts();
    const key = { Authorization: `Bearer ${SECRET}` };

    expect((await exportFile(key)).status).toBe(200);
    expect((await countsOf(key)).status).toBe(200);
    const imported = await importFile(sampleFile(), key);
    expect(imported.status).toBe(403);
    expect((await imported.json()).error.code).toBe("forbidden");
    expect((await deleteAll("?confirm=delete-all-data", key)).status).toBe(403);

    expect(await counts()).toEqual(before);
  });
});

describe("GET /api/v1/backup", () => {
  it("returns the raw envelope as a download, not wrapped in { data }", async () => {
    await importFile(sampleFile());
    const response = await exportFile();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="morgenmachich-backup-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const file = await response.json();
    expect(file).toMatchObject({ app: BACKUP_APP_NAME, version: BACKUP_VERSION });
    expect(Object.keys(file.data).sort()).toEqual([
      "dashboardEntries",
      "labels",
      "settings",
      "taskSeries",
      "tasks",
    ]);
    expect(file.data.settings.statsSince).toBe("2026-09-01T00:00:00.000Z");
  });

  it("refuses unknown query parameters (422)", async () => {
    const response = await backupRoute.GET(new Request(`${BACKUP}?format=csv`), noParams);
    expect(await issuesOf(response)).toEqual([
      { path: "format", message: "Unknown query parameter" },
    ]);
  });
});

describe("PUT /api/v1/backup", () => {
  it("round-trips: export, then import into another user gives the same counts, fresh ids", async () => {
    await importFile(sampleFile());
    const first = await counts();
    expect(first.tasks).toBeGreaterThan(0);
    expect(first.taskSeries).toBeGreaterThan(0);
    expect(first.labels).toBeGreaterThan(0);
    const firstIds = new Set((await api().getTasks()).map((t) => t.id));
    const file = await (await exportFile()).text();

    await newUser();
    const response = await importFile(file);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual(first);
    expect(await counts()).toEqual(first);
    const secondIds = (await api().getTasks()).map((t) => t.id);
    expect(secondIds.some((id) => firstIds.has(id))).toBe(false);
  });

  it("replaces everything and is idempotent", async () => {
    await api().createLabel({ name: "old-label", color: LABEL_COLOR_HEXES[0] });
    const once = await importFile(sampleFile());
    const twice = await importFile(sampleFile());
    expect((await twice.json()).data).toEqual((await once.json()).data);
    expect((await api().getLabels()).map((l) => l.name)).not.toContain("old-label");
  });

  it("answers 422 with one issue per message for a broken file; the data stays", async () => {
    await importFile(sampleFile());
    const before = await counts();

    const notBackup = await issuesOf(await importFile(JSON.stringify({ hello: "world" })));
    expect(notBackup).toEqual([
      { path: "", message: "This doesn't look like a MorgenMachIch backup file." },
    ]);
    expect((await importFile("{ broken")).status).toBe(422);

    const file = JSON.parse(sampleFile());
    file.data.tasks[0].labelIds = ["missing"];
    file.data.labels.push({ id: "x" });
    const issues = await issuesOf(await importFile(JSON.stringify(file)));
    expect(issues.length).toBeGreaterThanOrEqual(2);
    expect(issues.every((issue) => issue.path === "")).toBe(true);

    expect(await counts()).toEqual(before);
  });

  it("caps the messages at 20 plus a summary line", async () => {
    const file = JSON.parse(sampleFile());
    file.data.tasks = Array.from({ length: 30 }, () => ({ title: "x" }));
    const issues = await issuesOf(await importFile(JSON.stringify(file)));
    expect(issues).toHaveLength(21);
    expect(issues[20].message).toBe("…and more problems.");
  });

  it("refuses a file with a longer title, subtask or label name; the data stays (#656)", async () => {
    await importFile(sampleFile());
    const before = await counts();
    const file = JSON.parse(sampleFile());
    file.data.tasks[0].title = "x".repeat(501);
    file.data.labels[0].name = "x".repeat(101);
    const messages = (await issuesOf(await importFile(JSON.stringify(file)))).map((i) => i.message);
    expect(messages).toContainEqual(expect.stringMatching(/^Task #1 .*title: At most 500/));
    expect(messages).toContainEqual(expect.stringMatching(/^Label #1 .*name: At most 100/));
    expect(await counts()).toEqual(before);
  });

  it("answers 422 (not 500) for an invalid series start date", async () => {
    const file = JSON.parse(sampleFile());
    file.data.taskSeries = [makeSeries({ title: "Gym", startDate: "foo" })];
    file.data.tasks = [];
    expect(await issuesOf(await importFile(JSON.stringify(file)))).toEqual([
      { path: "", message: 'Series #1 ("Gym") is invalid — startDate: Invalid ISO datetime' },
    ]);
  });

  it("accepts a v1 file", async () => {
    const file = JSON.parse(sampleFile());
    file.version = 1;
    delete file.data.settings;
    const response = await importFile(JSON.stringify(file));
    expect(response.status).toBe(200);
    expect((await response.json()).data.tasks).toBeGreaterThan(0);
  });

  it("needs a saved time zone (422 timeZone)", async () => {
    state.userId = await createTestUser(state.db as Database);
    expect(await issuesOf(await importFile(sampleFile()))).toEqual([
      { path: "timeZone", message: "Save the time zone in the settings first" },
    ]);
  });

  it("answers 413 above 5 MB and 415 for another content type", async () => {
    const big = await importFile("x".repeat(5 * 1024 * 1024 + 1));
    expect(big.status).toBe(413);
    expect((await big.json()).error.code).toBe("payload_too_large");
    const text = await importFile(sampleFile(), { "Content-Type": "text/plain" });
    expect(text.status).toBe(415);
    expect(await counts()).toEqual(NO_DATA);
  });
});

describe("rate limit and caps (#544)", () => {
  it("shares 5 imports / deletes per user in 10 minutes, then 429 with Retry-After", async () => {
    await importFile(sampleFile());
    await importFile(sampleFile());
    await importFile(JSON.stringify({ broken: true })); // failed attempts count too
    expect((await deleteAll("?confirm=delete-all-data")).status).toBe(204);
    expect((await deleteAll()).status).toBe(422);

    const limited = await importFile(sampleFile());
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.code).toBe("rate_limited");
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await deleteAll("?confirm=delete-all-data")).status).toBe(429);
    expect(await counts()).toEqual(NO_DATA);

    // Another user has their own budget.
    await newUser();
    expect((await importFile(sampleFile())).status).toBe(200);
  });

  it("refuses a file with more labels than the cap or a long note (422), data unchanged", async () => {
    await importFile(sampleFile());
    const before = await counts();
    const file = JSON.parse(sampleFile());
    const extra = 201 - file.data.labels.length;
    file.data.labels.push(
      ...Array.from({ length: extra }, (_, i) => ({
        id: `l${i}`,
        name: `label-${i}`,
        color: LABEL_COLOR_HEXES[0],
        createdAt: now.toISOString(),
      })),
    );
    file.data.tasks[0].notes = "x".repeat(10_001);
    expect(await issuesOf(await importFile(JSON.stringify(file)))).toEqual([
      { path: "", message: "The backup has 201 labels; at most 200 can be imported." },
      {
        path: "",
        message: `Task "${file.data.tasks[0].title}" has notes longer than 10000 characters.`,
      },
    ]);
    expect(await counts()).toEqual(before);
  });
});

describe("one import at a time (#654)", () => {
  it("refuses an import of any account while one runs, changes nothing, then takes the next", async () => {
    await importFile(sampleFile());
    const before = await counts();
    let finish = () => {};
    const running = runImport(() => new Promise<void>((resolve) => (finish = resolve)));

    const refused = await importFile(JSON.stringify({ broken: true }));
    expect(refused.status).toBe(429);
    expect((await refused.json()).error.code).toBe("rate_limited");
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(await counts()).toEqual(before);

    finish();
    await running;
    expect((await importFile(sampleFile())).status).toBe(200);
  });

  it("is free again after a failed import", async () => {
    expect((await importFile(JSON.stringify({ broken: true }))).status).toBe(422);
    expect(importSlot.size()).toBe(0);
    expect((await importFile(sampleFile())).status).toBe(200);
  });

  it("doesn't hold up others while a file is still uploading", async () => {
    let upload!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => void (upload = controller),
    });
    const slow = backupRoute.PUT(
      new Request(BACKUP, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit),
      noParams,
    );
    expect((await importFile(sampleFile())).status).toBe(200);
    upload.enqueue(new TextEncoder().encode(sampleFile()));
    upload.close();
    expect((await slow).status).toBe(200);
  });
});

describe("export while a complete read is running (#658)", () => {
  it("waits for its turn; a wrong query and an import don't", async () => {
    const others = holdReads(MAX_FULL_READS);
    const read = backupRoute.GET(new Request(BACKUP), noParams);
    expect(await isWaiting(read)).toBe(true);
    expect((await backupRoute.GET(new Request(`${BACKUP}?x=1`), noParams)).status).toBe(422);
    expect((await importFile(sampleFile())).status).toBe(200);
    await others.release();
    const response = await read;
    expect(response.status).toBe(200);
    expect((await response.json()).app).toBe(BACKUP_APP_NAME);
  });
});

describe("export that takes too long (#663)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("answers 503 `timeout`, and the next export gets its file", async () => {
    let started!: () => void;
    const reading = new Promise<void>((resolve) => (started = resolve));
    // The export's transaction never ends, like one on a dead connection.
    vi.spyOn(state.db as Database, "transaction").mockImplementationOnce(() => {
      started();
      return new Promise<never>(() => {});
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stuck = exportFile();
    await reading;
    await vi.advanceTimersByTimeAsync(FULL_READ_LIMIT_MS);
    const response = await stuck;
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("timeout");
    vi.useRealTimers();
    expect((await exportFile()).status).toBe(200);
  });
});

describe("GET / DELETE /api/v1/data", () => {
  it("counts the live rows", async () => {
    expect(await counts()).toEqual(NO_DATA);
    await importFile(sampleFile());
    const data = await counts();
    expect(data.labels).toBe((await api().getLabels()).length);
    expect(data.tasks).toBe((await api().getTasks()).length);
  });

  it("adds the training counts for the owner's session only, never for a key (#597)", async () => {
    const plain = NO_DATA;
    const key = { Authorization: `Bearer mmi_${"a".repeat(43)}` };
    await api().createExercise({ name: "Squat" });
    state.ownerId = null;
    expect(await counts()).toEqual(plain);
    state.ownerId = state.userId;
    expect(await counts()).toEqual({ ...plain, trainings: 0, workouts: 0, exercises: 1 });
    expect((await (await countsOf(key)).json()).data).toEqual(plain);
    state.ownerId = null;
  });

  it("refuses a file with a NUL character (422) and keeps the data (#597)", async () => {
    await importFile(sampleFile());
    const before = await counts();
    const file = JSON.parse(sampleFile());
    file.data.tasks[0].title = `a${String.fromCharCode(0)}`;
    expect(await issuesOf(await importFile(JSON.stringify(file)))).toHaveLength(1);
    expect(await counts()).toEqual(before);
  });

  it("imports the account's own export with control characters without them (#665)", async () => {
    const task = await api().createTask(newTask({ title: "a\u0001b", notes: "c\u0002\n" }));
    await api().ensureLabels(["Wo\u0003rk"]);
    const text = await (await exportFile()).text();
    expect(JSON.parse(text).data.tasks[0].title).toBe("a\u0001b");
    expect((await importFile(text)).status).toBe(200);
    expect(await api().getTasks()).toMatchObject([{ title: "ab", notes: "c\n" }]);
    expect((await api().getLabels()).map((label) => label.name)).toEqual(["Work"]);
    expect(task.title).toBe("a\u0001b");
  });

  it("imports the account's own export with control characters in dashboard entries", async () => {
    const date = "2026-12-31";
    await api().createDashboardEntry(
      { date, kind: "note", title: "a\u0001b", body: "c\u0002" },
      "ui",
    );
    await api().putDailyEntry(date, "review", { title: "\u0001 \u0002", body: "\u0003\n" }, "ui");
    const text = await (await exportFile()).text();
    expect(JSON.parse(text).data.dashboardEntries).toHaveLength(2);
    expect((await importFile(text)).status).toBe(200);
    const entries = await api().getDashboardEntries({ from: date, to: date });
    expect(entries.map(({ title, body }) => [title, body]).sort()).toEqual([
      ["Untitled", "Untitled"],
      ["ab", "c"],
    ]);
  });

  it("needs confirm=delete-all-data (422), else deletes nothing", async () => {
    await importFile(sampleFile());
    const before = await counts();
    for (const query of ["", "?confirm=yes", "?confirm=DELETE-ALL-DATA"]) {
      expect(await issuesOf(await deleteAll(query)), query).toEqual([
        { path: "confirm", message: "Send confirm=delete-all-data to delete all data" },
      ]);
    }
    expect((await deleteAll("?confirm=delete-all-data&force=1")).status).toBe(422);
    expect(await counts()).toEqual(before);
  });

  it("deletes everything (204) and keeps the time zone", async () => {
    await importFile(sampleFile());
    const response = await deleteAll("?confirm=delete-all-data");
    expect(response.status).toBe(204);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await counts()).toEqual(NO_DATA);
    expect((await api().getSettings()).timeZone).toBe("Europe/Berlin");
  });
});
