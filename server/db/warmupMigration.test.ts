import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Migration 0009 (#615) on a database that already has data: existing trainings and sessions are
 * no warm-ups, and the version still running keeps writing without the new column.
 */
const FOLDER = resolve(process.cwd(), "server/db/migrations");
const TAG = "0009_warm_up_mark";
const USER = "00000000-0000-4000-8000-000000000001";

const { entries } = JSON.parse(readFileSync(resolve(FOLDER, "meta/_journal.json"), "utf8")) as {
  entries: { tag: string }[];
};
const migration = (tag: string) => readFileSync(resolve(FOLDER, `${tag}.sql`), "utf8");

let client: PGlite;

const insertBoth = () =>
  client.exec(`
    insert into trainings (id, user_id, name, format)
    values (gen_random_uuid(), '${USER}', 'Full body', 'circuit');
    insert into workouts (id, user_id, date, title, format, status, completed_at)
    values (gen_random_uuid(), '${USER}', '2026-12-27', 'Full body', 'circuit', 'completed', now());
  `);

beforeEach(async () => {
  client = new PGlite();
  await client.exec(`
    create schema neon_auth;
    create table neon_auth."user" (id uuid primary key);
    insert into neon_auth."user" values ('${USER}');
  `);
  const index = entries.findIndex((entry) => entry.tag === TAG);
  expect(index).toBeGreaterThan(0);
  for (const { tag } of entries.slice(0, index)) await client.exec(migration(tag));
  await insertBoth();
});
afterEach(() => client.close());

const rows = async (table: string) =>
  (await client.query<Record<string, unknown>>(`select * from ${table} order by id`)).rows;

describe("migration 0009_warm_up_mark", () => {
  it("marks nothing and keeps every other value", async () => {
    const before = { trainings: await rows("trainings"), workouts: await rows("workouts") };
    await client.exec(migration(TAG));
    for (const table of ["trainings", "workouts"] as const) {
      expect(await rows(table), table).toEqual(
        before[table].map((row) => ({ ...row, is_warmup: false })),
      );
    }
  });

  it("lets the running version insert without the mark", async () => {
    await client.exec(migration(TAG));
    await insertBoth();
    for (const table of ["trainings", "workouts"]) {
      expect(
        (await rows(table)).map((row) => row.is_warmup),
        table,
      ).toEqual([false, false]);
    }
  });
});
