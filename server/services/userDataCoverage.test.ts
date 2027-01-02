import { randomUUID } from "node:crypto";
import { getTableColumns, is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { services, type DataCounts, type Services } from "@/server/services";
import type { TrainingCounts } from "@/server/services/backup";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newSeries, newSet, newTask, newTraining, newWorkout } from "@/server/test/fixtures";

/**
 * Every table with user data is covered by "Delete all data", the counts in Settings and an
 * export (#648). A new table fails here until it is in `COVERAGE`, and the entry is checked
 * against the real services: `fill()` needs a row of it too.
 */
type Coverage = {
  /** What "Delete all data" does; a kept table needs a reason. */
  onDelete: "deleted" | { kept: string };
  /** The counts that show its rows; none needs a reason. */
  counted: (keyof DataCounts | keyof TrainingCounts)[] | { not: string };
  /** The export that contains it; none needs a reason. */
  exported: "backup" | "training" | { not: string };
};

/** The key is the name of the table's export in `server/db/schema.ts`. */
const COVERAGE: Record<string, Coverage> = {
  labels: { onDelete: "deleted", counted: ["labels"], exported: "backup" },
  taskSeries: { onDelete: "deleted", counted: ["taskSeries"], exported: "backup" },
  tasks: { onDelete: "deleted", counted: ["tasks"], exported: "backup" },
  subtasks: { onDelete: "deleted", counted: { not: "part of its task" }, exported: "backup" },
  taskLabels: { onDelete: "deleted", counted: { not: "part of its task" }, exported: "backup" },
  seriesLabels: { onDelete: "deleted", counted: { not: "part of its series" }, exported: "backup" },
  dashboardEntries: {
    onDelete: "deleted",
    counted: ["dashboardEntries", "dashboardItems"],
    exported: "backup", // without suggestions and waiting items, they are replaced daily (#426)
  },
  exercises: { onDelete: "deleted", counted: ["exercises"], exported: "training" },
  trainings: { onDelete: "deleted", counted: ["trainings"], exported: "training" },
  trainingExercises: {
    onDelete: "deleted",
    counted: { not: "part of its training" },
    exported: "training",
  },
  workouts: { onDelete: "deleted", counted: ["workouts"], exported: "training" },
  workoutSets: {
    onDelete: "deleted",
    counted: { not: "part of its session" },
    exported: "training",
  },
  appSettings: {
    onDelete: { kept: "the time zone stays, the stats start date is reset" },
    counted: { not: "settings, one row per user" },
    exported: "backup", // only the stats start date
  },
  apiKeys: {
    onDelete: { kept: "access, not content; revoked in Settings" },
    counted: { not: "listed in Settings on their own" },
    exported: { not: "a file must not carry access, and only the hash is stored" },
  },
};

const allTables = Object.entries(schema).flatMap(([name, value]): [string, PgTable][] =>
  is(value, PgTable) ? [[name, value]] : [],
);

/** Tables with a `userId`, a reference to the user, or a reference to such a table (cascade). */
function findUserTables(tables: [string, PgTable][]): [string, PgTable][] {
  const found = new Set<PgTable>();
  const belongsToUser = (table: PgTable) =>
    "userId" in getTableColumns(table) ||
    getTableConfig(table).foreignKeys.some((key) => {
      const target = key.reference().foreignTable;
      return found.has(target) || getTableConfig(target).schema === "neon_auth";
    });
  let before: number;
  do {
    before = found.size;
    for (const [, table] of tables) if (belongsToUser(table)) found.add(table);
  } while (found.size > before);
  return tables.filter(([, table]) => found.has(table));
}

const userTables = findUserTables(allTables);

let db: Database;
let close: () => Promise<void>;
let api: Services;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

/** At least one row in every table with user data. */
async function fill(userId: string) {
  await api.updateSettings({ timeZone: "Europe/Berlin", statsSince: "2026-09-01T00:00:00.000Z" });
  await api.createApiKey(
    { name: "Key", scopes: ["read"], source: "claude", expiresInDays: null },
    { ownerId: userId },
  );

  const label = await api.createLabel({ name: "Work", color: LABEL_COLOR_HEXES[0] });
  await api.createTask(
    newTask({ labelIds: [label.id], subtasks: [{ id: randomUUID(), title: "Step", done: false }] }),
  );
  await api.createTaskSeries(newSeries({ labelIds: [label.id] }));

  const squat = await api.createExercise({ name: "Squat" });
  await api.createTraining(
    newTraining({ exercises: [{ exerciseId: squat.id, reps: 10, weightKg: 14 }] }),
  );
  await api.createWorkout(newWorkout({ sets: [newSet(squat.id)] }));

  const date = "2026-12-30";
  await api.createDashboardEntry({ date, kind: "note", title: null, body: "Hi" }, "ui");
  await api.replaceDashboardItems(
    "suggestion",
    [{ key: "a", title: "A", reason: "Why", action: "create_task", body: "" }],
    "manager",
  );
}

/** The names of the tables that have at least one row. */
async function tablesWithRows(): Promise<string[]> {
  const names: string[] = [];
  for (const [name, table] of userTables) {
    if ((await db.$count(table)) > 0) names.push(name);
  }
  return names.sort();
}

describe("every table with user data (#648)", () => {
  it("is in COVERAGE", () => {
    const names = userTables.map(([name]) => name);
    expect(
      names.filter((name) => !(name in COVERAGE)),
      "missing in COVERAGE",
    ).toEqual([]);
    expect(
      Object.keys(COVERAGE).filter((name) => !names.includes(name)),
      "in COVERAGE, but not a table with user data",
    ).toEqual([]);
  });
});

describe("every table with user data, with real rows (#648)", () => {
  /** One user per test, so every row in the database is this user's. */
  beforeEach(async () => {
    await db.execute(sql`delete from neon_auth."user"`);
    const userId = await createTestUser(db);
    api = services({ db, userId, source: "ui" });
    await fill(userId);
  });

  it("has a row in this test, or the checks below would prove nothing", async () => {
    expect(await tablesWithRows()).toEqual(userTables.map(([name]) => name).sort());
  });

  it("is empty after deleteAllData(), except the kept ones", async () => {
    await api.deleteAllData();
    const left = await tablesWithRows();
    const kept = Object.keys(COVERAGE).filter((name) => COVERAGE[name].onDelete !== "deleted");
    expect(
      left.filter((name) => !kept.includes(name)),
      "not deleted",
    ).toEqual([]);
    expect(
      kept.filter((name) => !left.includes(name)),
      "deleted, but listed as kept",
    ).toEqual([]);
  });

  it("is counted as listed", async () => {
    const counts: Record<string, number> = {
      ...(await api.getDataCounts()),
      ...(await api.getTrainingCounts()),
    };
    const listed = Object.values(COVERAGE).flatMap(({ counted }) =>
      Array.isArray(counted) ? counted : [],
    );
    expect(Object.keys(counts).sort()).toEqual([...listed].sort());

    for (const [name, table] of userTables) {
      const counted = COVERAGE[name]?.counted;
      if (!Array.isArray(counted)) continue;
      const sum = counted.reduce((total, key) => total + counts[key], 0);
      expect(sum, name).toBe(await db.$count(table));
    }
  });

  /** An export contains a table if it changes once the table's rows are gone. */
  it.each(userTables)("%s is in the listed export", async (name, table) => {
    const exports = async () => ({
      backup: JSON.stringify(await api.exportAll()),
      training: JSON.stringify(await api.exportTrainingData()),
    });
    const before = await exports();
    await db.delete(table);
    const after = await exports();
    const changed = (["backup", "training"] as const).filter((key) => before[key] !== after[key]);
    const exported = COVERAGE[name]?.exported;
    expect(changed).toEqual(typeof exported === "string" ? [exported] : []);
  });
});
