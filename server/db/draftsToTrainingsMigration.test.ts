import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import { services } from "@/server/services";

/** Migration 0006 (#572): open drafts become trainings, completed sessions join by name. */
const FOLDER = resolve(process.cwd(), "server/db/migrations");
const TAG = "0006_drafts_to_trainings";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, OTHER, SQUAT, ROW] = [uuid(1), uuid(2), uuid(10), uuid(11)];
const BEFORE = "2026-12-01T08:00:00.000Z";

const { entries } = JSON.parse(readFileSync(resolve(FOLDER, "meta/_journal.json"), "utf8")) as {
  entries: { tag: string }[];
};
const migration = (tag: string) => readFileSync(resolve(FOLDER, `${tag}.sql`), "utf8");

let client: PGlite;
const api = (userId = ME) =>
  services({ db: drizzle(client, { schema }), userId, source: "ui" as const });
/** Migrations after 0006: the services that read the result need the current tables. */
let later: string[] = [];
async function migrateDrafts() {
  await client.exec(migration(TAG));
  for (const tag of later.splice(0)) await client.exec(migration(tag));
}

type Values = Partial<{
  user: string;
  title: string | null;
  format: string;
  rounds: number | null;
  status: string;
  createdAt: string;
  deleted: boolean;
  trainingId: string;
}>;

/** A workout row as the version before #572 wrote it. */
async function workout(id: string, values: Values = {}) {
  const { user = ME, title = "Full body", format = "circuit", status = "draft" } = values;
  await client.query(
    `insert into workouts (id, user_id, date, title, format, work_s, rest_s, rounds, status,
       completed_at, created_at, updated_at, deleted_at, training_id)
     values ($1, $2, '2026-12-12', $3, $4, 40, 20, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id,
      user,
      title,
      format,
      values.rounds === undefined ? 2 : values.rounds,
      status,
      status === "completed" ? BEFORE : null,
      values.createdAt ?? BEFORE,
      BEFORE,
      values.deleted ? BEFORE : null,
      values.trainingId ?? null,
    ],
  );
}

type SetRow = [exercise: string, round: number, position: number, reps?: number, kg?: number];
async function sets(workoutId: string, list: SetRow[]) {
  for (const [exercise, round, position, reps = null, kg = null] of list) {
    await client.query(
      `insert into workout_sets (id, workout_id, exercise_id, round, position, reps, weight_kg)
       values (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
      [workoutId, exercise, round, position, reps, kg],
    );
  }
}

const names = async (userId = ME) => (await api(userId).getTrainings()).map((t) => t.name);
const raw = async (id: string) =>
  (await client.query<Record<string, unknown>>(`select * from workouts where id = $1`, [id]))
    .rows[0];

beforeEach(async () => {
  client = new PGlite();
  await client.exec(`
    create schema neon_auth;
    create table neon_auth."user" (id uuid primary key);
    insert into neon_auth."user" values ('${ME}'), ('${OTHER}');
  `);
  const index = entries.findIndex((entry) => entry.tag === TAG);
  for (const { tag } of entries.slice(0, index)) await client.exec(migration(tag));
  later = entries.slice(index + 1).map(({ tag }) => tag);
  await client.exec(`
    insert into exercises (id, user_id, name) values
      ('${SQUAT}', '${ME}', 'Goblet squat'), ('${ROW}', '${ME}', 'One-arm row');
  `);
});
afterEach(() => client.close());

describe("migration 0006_drafts_to_trainings", () => {
  it("turns a draft into a training with its settings, order and heaviest weights", async () => {
    await workout(uuid(20));
    await sets(uuid(20), [
      [ROW, 1, 0, 10, 12],
      [SQUAT, 1, 1, 12],
      [ROW, 2, 0, 8, 14.5],
      [SQUAT, 2, 1, 15],
    ]);
    await migrateDrafts();
    const trainings = await api().getTrainings();
    expect(trainings).toMatchObject([
      {
        name: "Full body",
        format: "circuit",
        workS: 40,
        restS: 20,
        rounds: 2,
        openWorkoutId: null,
        createdAt: BEFORE,
        exercises: [
          { exerciseId: ROW, reps: 8, weightKg: 14.5 },
          { exerciseId: SQUAT, reps: 15, weightKg: null },
        ],
      },
    ]);
    // No longer an open session, but nothing is erased.
    expect(await api().getWorkouts()).toEqual([]);
    expect((await raw(uuid(20))).deleted_at).not.toBeNull();
    const kept = await client.query(`select 1 from workout_sets`);
    expect(kept.rows).toHaveLength(4);
  });

  it("names untitled drafts by format and day, and numbers names that are taken", async () => {
    const drafts: Values[] = [
      { title: "Legs" },
      { title: " LEGS " },
      { title: "legs" },
      { title: null },
      { title: null, format: "emom" },
      { title: "  " },
    ];
    for (const [i, values] of drafts.entries()) {
      await workout(uuid(20 + i), { ...values, createdAt: `2026-12-0${i + 1}T08:00:00Z` });
    }
    await migrateDrafts();
    expect(await names()).toEqual([
      "Legs",
      "LEGS (2)",
      "legs (3)",
      "Circuit 12 Dec",
      "EMOM 12 Dec",
      "Circuit 12 Dec (2)",
    ]);
  });

  it("keeps a numbered name within 80 characters", async () => {
    await workout(uuid(20), { title: "x".repeat(80) });
    await workout(uuid(21), { title: "x".repeat(80), createdAt: "2026-12-02T08:00:00Z" });
    await migrateDrafts();
    expect(await names()).toEqual(["x".repeat(80), `${"x".repeat(76)} (2)`]);
  });

  it("limits the rounds so the training stays readable", async () => {
    const ids = Array.from({ length: 6 }, (_, i) => uuid(100 + i));
    for (const id of ids) {
      await client.query(`insert into exercises (id, user_id, name) values ($1, $2, $3)`, [
        id,
        ME,
        id,
      ]);
    }
    await workout(uuid(20), { rounds: 100 });
    await sets(
      uuid(20),
      ids.map((id, position) => [id, 1, position]),
    );
    await migrateDrafts();
    expect(await api().getTrainings()).toMatchObject([{ rounds: 83 }]);
  });

  it("takes missing rounds from the sets, and invents none without sets", async () => {
    await workout(uuid(20), { title: "Three", rounds: null });
    await sets(uuid(20), [
      [SQUAT, 1, 0],
      [SQUAT, 3, 0],
    ]);
    await workout(uuid(21), { title: "Empty", rounds: null, createdAt: "2026-12-02T08:00:00Z" });
    await migrateDrafts();
    expect(await api().getTrainings()).toMatchObject([
      { name: "Three", rounds: 3 },
      { name: "Empty", rounds: null, exercises: [] },
    ]);
  });

  it("keeps an exercise that was deleted, and at most 50 exercises", async () => {
    const ids = Array.from({ length: 51 }, (_, i) => uuid(100 + i));
    for (const id of ids) {
      await client.query(
        `insert into exercises (id, user_id, name, deleted_at) values ($1, $2, $3, $4)`,
        [id, ME, id, id === ids[0] ? BEFORE : null],
      );
    }
    await workout(uuid(20), { rounds: 100 });
    await sets(
      uuid(20),
      ids.map((id, position) => [id, 1, position]),
    );
    await migrateDrafts();
    const [training] = await api().getTrainings();
    expect(training.rounds).toBe(10);
    expect(training.exercises.map((e) => e.exerciseId)).toEqual(ids.slice(0, 50));
  });

  it("assigns completed sessions with the same name without changing them", async () => {
    await workout(uuid(20), { title: "Legs" });
    await workout(uuid(21), { title: "legs", status: "completed" });
    await workout(uuid(22), { title: "Arms", status: "completed" });
    await workout(uuid(23), { title: null, status: "completed" });
    await workout(uuid(24), { title: "Legs", status: "completed", user: OTHER });
    const before = await raw(uuid(21));
    await migrateDrafts();
    const [legs] = await api().getTrainings();
    expect((await api().getTrainingWorkouts(legs.id)).map((w) => w.id)).toEqual([uuid(21)]);
    // `is_warmup` comes from a later migration (#615).
    expect(await raw(uuid(21))).toEqual({ ...before, training_id: legs.id, is_warmup: false });
    for (const id of [22, 23, 24]) expect((await raw(uuid(id))).training_id).toBeNull();
  });

  it("assigns sessions completed after their training was created", async () => {
    const training = uuid(30);
    await client.exec(`insert into trainings (id, user_id, name, format)
      values ('${training}', '${ME}', 'Legs', 'sets')`);
    await workout(uuid(21), { title: "Legs", status: "completed" });
    await workout(uuid(22), { title: "Legs", createdAt: "2026-12-02T08:00:00Z" });
    await migrateDrafts();
    expect((await raw(uuid(21))).training_id).toBe(training);
    expect((await names()).sort()).toEqual(["Legs", "Legs (2)"]);
  });

  it("leaves deleted drafts, open sessions of a training and users without drafts alone", async () => {
    const training = uuid(30);
    await client.exec(`insert into trainings (id, user_id, name, format)
      values ('${training}', '${ME}', 'Legs', 'sets')`);
    await workout(uuid(20), { title: "Old", deleted: true });
    await workout(uuid(21), { title: "Legs", trainingId: training });
    await migrateDrafts();
    expect(await api().getTrainings()).toMatchObject([{ id: training, openWorkoutId: uuid(21) }]);
    expect(await names(OTHER)).toEqual([]);
  });

  it("separates users and changes nothing on a second run", async () => {
    await workout(uuid(20));
    await workout(uuid(21), { user: OTHER });
    await migrateDrafts();
    await migrateDrafts();
    expect(await names()).toEqual(["Full body"]);
    expect(await names(OTHER)).toEqual(["Full body"]);
  });
});
