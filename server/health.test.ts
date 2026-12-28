import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";
import { buildHealthBody, checkDatabase, healthHttpStatus, shortCommit } from "@/server/health";
import { createTestDb } from "@/server/test/db";

let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

describe("checkDatabase", () => {
  it("reports ok with the measured latency", async () => {
    let tick = 100;
    const result = await checkDatabase(
      () => db,
      5_000,
      () => (tick += 12),
    );
    expect(result).toEqual({ status: "ok", latencyMs: 12 });
  });

  it("reports unavailable when the database cannot be created (e.g. missing DATABASE_URL)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await checkDatabase(() => {
      throw new Error("Invalid server environment — DATABASE_URL: missing");
    });
    expect(result).toEqual({ status: "unavailable" });
    expect(log).toHaveBeenCalledWith(
      "[health] database check failed:",
      expect.stringContaining("DATABASE_URL: missing"),
    );
    log.mockRestore();
  });

  it("reports unavailable when the query fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { execute: () => Promise.reject(new Error("connection refused")) };
    expect(await checkDatabase(() => broken as unknown as Database)).toEqual({
      status: "unavailable",
    });
    log.mockRestore();
  });

  it("reports unavailable when the query takes longer than the timeout", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const hanging = { execute: () => new Promise(() => {}) };
    expect(await checkDatabase(() => hanging as unknown as Database, 20)).toEqual({
      status: "unavailable",
    });
    expect(log).toHaveBeenCalledWith("[health] database check failed:", "timed out after 20 ms");
    log.mockRestore();
  });
});

describe("checkDatabase: migrations (#607)", () => {
  // Each test changes the migration records, so each one gets its own migrated database.
  async function withDb(run: (db: Database) => Promise<void>) {
    const test = await createTestDb();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await run(test.db);
    } finally {
      log.mockRestore();
      await test.close();
    }
  }
  const RECORDS = sql`drizzle.__drizzle_migrations`;
  /** `when` of 0007_training_weight_changed in the journal. */
  const MIGRATION_0007 = 1798019191197;

  it("reports missing migrations and logs only their names", () =>
    withDb(async (db) => {
      await db.execute(sql`delete from ${RECORDS} where created_at > ${MIGRATION_0007}`);
      expect(await checkDatabase(() => db)).toEqual({ status: "migrations_missing" });
      expect(console.error).toHaveBeenCalledWith(
        "[health] missing migrations:",
        expect.stringMatching(/^0008_feed_reset_markers/),
      );
    }));

  it("reports every migration as missing when none is recorded", () =>
    withDb(async (db) => {
      await db.execute(sql`delete from ${RECORDS}`);
      expect(await checkDatabase(() => db)).toEqual({ status: "migrations_missing" });
      expect(console.error).toHaveBeenCalledWith(
        "[health] missing migrations:",
        expect.stringMatching(/^0000_init, 0001_occurrences_generated_on, /),
      );
    }));

  it("reports ok when the database is ahead of the code", () =>
    withDb(async (db) => {
      await db.execute(
        sql`insert into ${RECORDS} (hash, created_at) values ('newer', ${Date.UTC(2100, 0, 1)})`,
      );
      expect(await checkDatabase(() => db)).toMatchObject({ status: "ok" });
      expect(console.error).not.toHaveBeenCalled();
    }));

  it("reports unavailable, not ok, when the migration records cannot be read", () =>
    withDb(async (db) => {
      await db.execute(sql`drop table ${RECORDS}`);
      expect(await checkDatabase(() => db)).toEqual({ status: "unavailable" });
      expect(console.error).toHaveBeenCalledWith(
        "[health] database check failed:",
        expect.stringContaining("__drizzle_migrations"),
      );
    }));

  it("reports unavailable when only the migration query takes longer than the timeout", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const hanging = {
      execute: () => Promise.resolve([]),
      select: () => ({ from: () => new Promise(() => {}) }),
    };
    expect(await checkDatabase(() => hanging as unknown as Database, 20)).toEqual({
      status: "unavailable",
    });
    expect(log).toHaveBeenCalledWith("[health] database check failed:", "timed out after 20 ms");
    log.mockRestore();
  });
});

describe("shortCommit", () => {
  it("shortens a git SHA to 7 characters", () => {
    expect(shortCommit("884b8a76ca73ff91147e4e27c13475200e2eb8ea")).toBe("884b8a7");
    expect(shortCommit(" 884B8A7 ")).toBe("884b8a7");
  });

  it("returns null without a valid SHA", () => {
    expect(shortCommit(undefined)).toBeNull();
    expect(shortCommit("")).toBeNull();
    expect(shortCommit("main")).toBeNull();
    expect(shortCommit("abc12")).toBeNull();
  });
});

describe("buildHealthBody / healthHttpStatus", () => {
  it("liveness: ok without a db field", () => {
    const body = buildHealthBody({ version: "0.1.0", commit: "884b8a7" });
    expect(body).toEqual({ status: "ok", version: "0.1.0", commit: "884b8a7" });
    expect("db" in body).toBe(false);
    expect(healthHttpStatus(body)).toBe(200);
  });

  it("deep check ok: 200 with the db result", () => {
    const body = buildHealthBody({
      version: "0.1.0",
      commit: null,
      db: { status: "ok", latencyMs: 24 },
    });
    expect(body).toEqual({
      status: "ok",
      version: "0.1.0",
      commit: null,
      db: { status: "ok", latencyMs: 24 },
    });
    expect(healthHttpStatus(body)).toBe(200);
  });

  it("deep check failed: 503, no error details", () => {
    const body = buildHealthBody({ version: "0.1.0", commit: null, db: { status: "unavailable" } });
    expect(body).toEqual({
      status: "unavailable",
      version: "0.1.0",
      commit: null,
      db: { status: "unavailable" },
    });
    expect(healthHttpStatus(body)).toBe(503);
  });

  it("migrations missing: 503 with its own db status", () => {
    const body = buildHealthBody({
      version: "0.1.0",
      commit: null,
      db: { status: "migrations_missing" },
    });
    expect(body).toEqual({
      status: "unavailable",
      version: "0.1.0",
      commit: null,
      db: { status: "migrations_missing" },
    });
    expect(healthHttpStatus(body)).toBe(503);
  });
});
