import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Migration 0005 (#570) on a database that already has data: it is additive, so existing rows
 * keep their values and the version still running keeps writing without `training_id`.
 */
const FOLDER = resolve(process.cwd(), "server/db/migrations");
const TAG = "0005_trainings";
const USER = "00000000-0000-4000-8000-000000000001";
const NEW_USER = "00000000-0000-4000-8000-000000000002";
const EXERCISE = "00000000-0000-4000-8000-000000000010";
const DRAFT = "00000000-0000-4000-8000-000000000020";
const DONE = "00000000-0000-4000-8000-000000000021";
const TRAINING = "00000000-0000-4000-8000-000000000030";

const { entries } = JSON.parse(readFileSync(resolve(FOLDER, "meta/_journal.json"), "utf8")) as {
  entries: { tag: string }[];
};
const migration = (tag: string) => readFileSync(resolve(FOLDER, `${tag}.sql`), "utf8");

let client: PGlite;

beforeEach(async () => {
  client = new PGlite();
  await client.exec(`
    create schema neon_auth;
    create table neon_auth."user" (id uuid primary key);
    insert into neon_auth."user" values ('${USER}'), ('${NEW_USER}');
  `);
  const before = entries.slice(
    0,
    entries.findIndex((entry) => entry.tag === TAG),
  );
  for (const { tag } of before) await client.exec(migration(tag));
  await client.exec(`
    insert into exercises (id, user_id, name) values ('${EXERCISE}', '${USER}', 'Goblet squat');
    insert into workouts (id, user_id, date, title, format, work_s, status, completed_at) values
      ('${DRAFT}', '${USER}', '2026-12-20', 'Full body', 'circuit', 40, 'draft', null),
      ('${DONE}', '${USER}', '2026-12-19', 'Full body', 'circuit', 40, 'completed', now());
    insert into workout_sets (id, workout_id, exercise_id, round, position, reps, weight_kg) values
      (gen_random_uuid(), '${DRAFT}', '${EXERCISE}', 1, 0, null, 14),
      (gen_random_uuid(), '${DONE}', '${EXERCISE}', 1, 0, 16, 12.5);
  `);
});
afterEach(() => client.close());

const rows = async (table: string) =>
  (await client.query<Record<string, unknown>>(`select * from ${table} order by id`)).rows;

describe("migration 0005_trainings", () => {
  it("keeps drafts, completed sessions and sets, and creates no training", async () => {
    const workoutsBefore = await rows("workouts");
    const setsBefore = await rows("workout_sets");
    await client.exec(migration(TAG));
    expect(await rows("workouts")).toEqual(
      workoutsBefore.map((workout) => ({ ...workout, training_id: null })),
    );
    expect(await rows("workout_sets")).toEqual(setsBefore);
    expect(await rows("trainings")).toEqual([]);
  });

  it("lets the running version insert without a training, also for a user without any", async () => {
    await client.exec(migration(TAG));
    await client.exec(`
      insert into workouts (id, user_id, date, format)
      values (gen_random_uuid(), '${NEW_USER}', '2026-12-22', 'sets');
    `);
    expect(await rows("workouts")).toHaveLength(3);
  });

  it("deleting the account removes trainings and assigned sessions in one go", async () => {
    await client.exec(migration(TAG));
    await client.exec(`
      insert into trainings (id, user_id, name, format)
      values ('${TRAINING}', '${USER}', 'Full body', 'circuit');
      insert into training_exercises (id, training_id, exercise_id, position)
      values (gen_random_uuid(), '${TRAINING}', '${EXERCISE}', 0);
      update workouts set training_id = '${TRAINING}';
      delete from neon_auth."user" where id = '${USER}';
    `);
    for (const table of ["trainings", "training_exercises", "workouts", "workout_sets"]) {
      expect(await rows(table), table).toEqual([]);
    }
  });
});
