import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";
import { createTestDb } from "@/server/test/db";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDb: mocks.getDb }));

import { GET } from "./route";

let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  // The database misses every migration; only the deep check may notice.
  await db.execute(sql`delete from drizzle.__drizzle_migrations`);
});
afterAll(() => close());
beforeEach(() => {
  mocks.getDb.mockReset().mockReturnValue(db);
});

const get = (path: string) => GET(new NextRequest(`https://morgenmachich.test${path}`));

describe("GET /api/health (#607)", () => {
  it("answers 200 without touching the database while a migration is missing", async () => {
    const response = await get("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("db");
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it("answers the deep check with 503 and no migration names", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await get("/api/health?db=1");
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      status: "unavailable",
      db: { status: "migrations_missing" },
    });
    expect(text).not.toContain("0000_init");
    log.mockRestore();
  });
});

describe("GET /api/health while a deep check hangs (#609)", () => {
  it("still answers the liveness check with 200", async () => {
    // A fresh module, so the result reused from the test above doesn't answer.
    vi.resetModules();
    const { GET } = await import("./route");
    const execute = vi.fn(() => new Promise(() => {}));
    mocks.getDb.mockReturnValue({ execute });
    void GET(new NextRequest("https://morgenmachich.test/api/health?db=1"));
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));

    const response = await GET(new NextRequest("https://morgenmachich.test/api/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("db");
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
