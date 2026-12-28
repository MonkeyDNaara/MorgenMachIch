import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { exerciseServices } from "@/server/services/exercises";
import { settingsServices } from "@/server/services/settings";
import { createTestDb, createTestUser } from "@/server/test/db";
import { newExercise } from "@/server/test/fixtures";

let db: Database;
let close: () => Promise<void>;
let me: ReturnType<typeof exerciseServices>;
let other: ReturnType<typeof exerciseServices>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

/** A fresh pair of users per test, so tests never see each other's rows. */
beforeEach(async () => {
  const mine = { db, userId: await createTestUser(db, "Me"), source: "ui" as const };
  const theirs = { db, userId: await createTestUser(db, "Other"), source: "ui" as const };
  me = exerciseServices(mine);
  other = exerciseServices(theirs);
  // The feeds need a settings row (#412); a real user gets it right after sign-in.
  for (const ctx of [mine, theirs]) {
    await settingsServices(ctx).updateSettings({ timeZone: "Europe/Berlin" });
  }
});

describe("create and read", () => {
  it("creates an exercise with a trimmed name and lists it", async () => {
    const created = await me.createExercise(newExercise({ name: "  Goblet squat " }));
    expect(created).toMatchObject({ name: "Goblet squat", kind: "strength" });
    expect(await me.getExercises()).toEqual([created]);
    expect(await me.getExercise(created.id)).toEqual(created);
  });

  it("defaults the kind to strength and keeps a given kind", async () => {
    expect((await me.createExercise({ name: "Row" })).kind).toBe("strength");
    expect((await me.createExercise({ name: "Dead bug", kind: "bodyweight" })).kind).toBe(
      "bodyweight",
    );
  });

  it("refuses a name that differs only in case, spaces or hyphens and saves nothing", async () => {
    await me.createExercise(newExercise({ name: "Goblet squat" }));
    const error = await me
      .createExercise(newExercise({ name: " goblet SQUAT " }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).issues[0].path).toBe("name");
    await expect(me.createExercise(newExercise({ name: "goblet-squat" }))).rejects.toThrow(
      ValidationError,
    );
    expect(await me.getExercises()).toHaveLength(1);
  });

  it("refuses an empty or too long name", async () => {
    await expect(me.createExercise(newExercise({ name: "   " }))).rejects.toThrow(ValidationError);
    await expect(me.createExercise(newExercise({ name: "x".repeat(81) }))).rejects.toThrow(
      ValidationError,
    );
    expect(await me.getExercises()).toEqual([]);
  });

  it("lets two users have an exercise with the same name", async () => {
    await me.createExercise(newExercise({ name: "Push-ups" }));
    await expect(other.createExercise(newExercise({ name: "Push-ups" }))).resolves.toBeDefined();
  });

  it("treats a malformed id as not found", async () => {
    expect(await me.getExercise("not-a-uuid")).toBeUndefined();
    await expect(me.updateExercise("not-a-uuid", { name: "X" })).rejects.toThrow(NotFoundError);
    await expect(me.deleteExercise("not-a-uuid")).rejects.toThrow(NotFoundError);
  });
});

describe("ensure", () => {
  it("creates only the missing exercises and returns all, each once, in the given order", async () => {
    const squat = await me.createExercise(newExercise({ name: "Goblet squat" }));
    const { exercises, created } = await me.ensureExercises([
      "Dead bug",
      "goblet squat",
      "Dead-bug",
    ]);
    expect(created.map((e) => e.name)).toEqual(["Dead bug"]);
    expect(exercises.map((e) => e.name)).toEqual(["Dead bug", "Goblet squat"]);
    expect(exercises[1]).toEqual(squat);
    expect(await me.getExercises()).toHaveLength(2);
  });

  it("creates new exercises with the given kind", async () => {
    const { created } = await me.ensureExercises(["Burpees"], "bodyweight");
    expect(created[0].kind).toBe("bodyweight");
  });

  it("saves nothing when one name is invalid", async () => {
    await expect(me.ensureExercises(["Lunges", ""])).rejects.toThrow(ValidationError);
    expect(await me.getExercises()).toEqual([]);
  });

  // PGlite has one connection, so this proves the result, not the advisory lock itself.
  it("two parallel ensures create the exercise once", async () => {
    await Promise.all([me.ensureExercises(["Swing"]), me.ensureExercises(["swing"])]);
    expect(await me.getExercises()).toHaveLength(1);
  });
});

describe("update and delete", () => {
  it("renames and changes the kind, with a newer updatedAt", async () => {
    const row = await me.createExercise(newExercise({ name: "Row" }));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    const updated = await me.updateExercise(row.id, { name: "One-arm row", kind: "strength" });
    expect(updated.name).toBe("One-arm row");
    vi.useRealTimers();
    expect(updated.updatedAt > row.updatedAt).toBe(true);
    expect(await me.getExercise(row.id)).toEqual(updated);
  });

  it("refuses a rename onto another exercise's name", async () => {
    await me.createExercise(newExercise({ name: "Squat" }));
    const lunge = await me.createExercise(newExercise({ name: "Lunge" }));
    await expect(me.updateExercise(lunge.id, { name: "SQUAT" })).rejects.toThrow(ValidationError);
  });

  it("allows renaming an exercise to a different spelling of its own name", async () => {
    const pushups = await me.createExercise(newExercise({ name: "Pushups" }));
    await expect(me.updateExercise(pushups.id, { name: "Push-ups" })).resolves.toMatchObject({
      name: "Push-ups",
    });
  });

  it("soft-deletes: the exercise leaves the list and its name is free again", async () => {
    const swing = await me.createExercise(newExercise({ name: "Swing" }));
    await me.deleteExercise(swing.id);
    expect(await me.getExercises()).toEqual([]);
    expect(await me.getExercise(swing.id)).toBeUndefined();
    await expect(me.createExercise(newExercise({ name: "Swing" }))).resolves.toBeDefined();
    await expect(me.deleteExercise(swing.id)).rejects.toThrow(NotFoundError);
  });
});

describe("other users", () => {
  it("never reads, changes or deletes another user's exercise", async () => {
    const mine = await me.createExercise(newExercise({ name: "Goblet squat" }));
    expect(await other.getExercises()).toEqual([]);
    expect(await other.getExercise(mine.id)).toBeUndefined();
    await expect(other.updateExercise(mine.id, { name: "Hacked" })).rejects.toThrow(NotFoundError);
    await expect(other.deleteExercise(mine.id)).rejects.toThrow(NotFoundError);
    expect(await me.getExercise(mine.id)).toEqual(mine);
  });
});

describe("changes feed", () => {
  it("lists exercises changed since the cursor and reports deleted ones", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T08:00:00Z") });
    const squat = await me.createExercise(newExercise({ name: "Goblet squat" }));
    const row = await me.createExercise(newExercise({ name: "Row" }));
    vi.setSystemTime(new Date("2026-12-10T09:00:00Z"));
    await me.deleteExercise(row.id);
    const feed = await me.listExerciseChanges("2026-12-10T08:30:00Z");
    vi.useRealTimers();
    expect(feed.items).toEqual([]);
    expect(feed.deleted).toEqual([{ id: row.id, deletedAt: "2026-12-10T09:00:00.000Z" }]);
    const all = await me.listExerciseChanges("2026-12-10T07:00:00Z");
    expect(all.items).toEqual([squat]);
    expect((await other.listExerciseChanges("2026-01-01T00:00:00Z")).deleted).toEqual([]);
  });

  it("refuses a malformed cursor", async () => {
    await expect(me.listExerciseChanges("yesterday")).rejects.toThrow(ValidationError);
  });
});
