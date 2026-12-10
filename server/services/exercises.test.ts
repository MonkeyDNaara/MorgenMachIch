import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/types";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { exerciseServices } from "@/server/services/exercises";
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
  me = exerciseServices({ db, userId: await createTestUser(db, "Me"), source: "ui" });
  other = exerciseServices({ db, userId: await createTestUser(db, "Other"), source: "ui" });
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
    await expect(me.createExercise(newExercise({ name: " goblet SQUAT " }))).rejects.toThrow(
      ValidationError,
    );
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

  it("two parallel ensures create the exercise once", async () => {
    await Promise.all([me.ensureExercises(["Swing"]), me.ensureExercises(["swing"])]);
    expect(await me.getExercises()).toHaveLength(1);
  });
});

describe("update and delete", () => {
  it("renames and changes the kind, with a newer updatedAt", async () => {
    const row = await me.createExercise(newExercise({ name: "Row" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const updated = await me.updateExercise(row.id, { name: "One-arm row", kind: "strength" });
    expect(updated.name).toBe("One-arm row");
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
