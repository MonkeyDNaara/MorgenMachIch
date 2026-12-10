import "server-only";
import { and, asc, eq, gt, isNull, type SQL } from "drizzle-orm";
import { normalizeExerciseName } from "@/lib/domain/exerciseNames";
import {
  ExerciseKindSchema,
  ExerciseSchema,
  NewExerciseSchema,
  type Exercise,
  type ExerciseKind,
  type NewExercise,
} from "@/lib/types/training";
import { exercises } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { cursorAt, deletedSince, readUpdatedSince, type Changes } from "@/server/services/changes";
import type { ServiceContext } from "@/server/services/context";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { exerciseToRow, parseRows, rowToExercise } from "@/server/services/mappers";
import { isUuid, lockUserScope } from "@/server/services/shared";

export type ExercisePatch = Partial<Pick<Exercise, "name" | "kind">>;

/** Exercise services (#432): each user's own list of exercises that workout sets refer to. */
export function exerciseServices(ctx: ServiceContext) {
  const { db, userId, source } = ctx;
  const live = and(eq(exercises.userId, userId), isNull(exercises.deletedAt));

  /** The user's exercises, oldest first (id breaks ties of an `ensure` batch). */
  async function selectExercises(tx: Database, where?: SQL): Promise<Exercise[]> {
    const rows = await tx
      .select()
      .from(exercises)
      .where(where ? and(live, where) : live)
      .orderBy(asc(exercises.createdAt), asc(exercises.id));
    return parseRows(ExerciseSchema, "exercise", rows.map(rowToExercise));
  }

  /** Two quick "Create …" taps must not both create the exercise. */
  const lockExercises = (tx: Database) => lockUserScope(tx, "exercises", userId);

  function assertNameFree(existing: Exercise[], name: string, exceptId?: string): void {
    const key = normalizeExerciseName(name);
    const clash = existing.find(
      (exercise) => exercise.id !== exceptId && normalizeExerciseName(exercise.name) === key,
    );
    if (clash) {
      throw new ValidationError("exercise", [
        { path: "name", message: `An exercise named "${clash.name}" already exists` },
      ]);
    }
  }

  async function insertExercise(
    tx: Database,
    input: { name: string; kind: ExerciseKind },
  ): Promise<Exercise> {
    // App clock, like every other `updated_at` a changes feed compares against (#456).
    const now = new Date().toISOString();
    const result = ExerciseSchema.safeParse({
      ...input,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });
    if (!result.success) throw new ValidationError("exercise", result.error);
    await tx.insert(exercises).values(exerciseToRow(result.data, { userId, source }));
    return result.data;
  }

  async function getExercises(): Promise<Exercise[]> {
    return selectExercises(db);
  }

  /** Changes feed: exercises changed or deleted after `updatedSince` (#507). */
  async function listExerciseChanges(
    updatedSince: string,
    now: Date = new Date(),
  ): Promise<Changes<Exercise>> {
    const since = readUpdatedSince(updatedSince);
    const cursor = cursorAt(now);
    const items = await selectExercises(db, gt(exercises.updatedAt, since));
    const deleted = await deletedSince(db, exercises, userId, since);
    return { items, deleted, cursor };
  }

  async function getExercise(id: string): Promise<Exercise | undefined> {
    if (!isUuid(id)) return undefined;
    const [row] = await db
      .select()
      .from(exercises)
      .where(and(live, eq(exercises.id, id)));
    return row ? parseRows(ExerciseSchema, "exercise", [rowToExercise(row)])[0] : undefined;
  }

  async function createExercise(input: NewExercise): Promise<Exercise> {
    const parsed = NewExerciseSchema.safeParse(input);
    if (!parsed.success) throw new ValidationError("exercise", parsed.error);
    return db.transaction(async (tx) => {
      await lockExercises(tx);
      assertNameFree(await selectExercises(tx), parsed.data.name);
      return insertExercise(tx, parsed.data);
    });
  }

  /**
   * Exercises for these names, creating the missing ones with `kind` (the session view's
   * "Create “…”"). Returns them in the order of `names`, each once, and which are new.
   */
  async function ensureExercises(
    names: string[],
    kind: ExerciseKind = "strength",
  ): Promise<{ exercises: Exercise[]; created: Exercise[] }> {
    const parsedKind = ExerciseKindSchema.safeParse(kind);
    if (!parsedKind.success) throw new ValidationError("exercise", parsedKind.error);
    return db.transaction(async (tx) => {
      await lockExercises(tx);
      const existing = await selectExercises(tx);
      const found: Exercise[] = [];
      const created: Exercise[] = [];
      for (const name of names) {
        const key = normalizeExerciseName(name);
        const match = [...existing, ...created].find(
          (exercise) => normalizeExerciseName(exercise.name) === key,
        );
        if (match) {
          if (!found.includes(match)) found.push(match);
          continue;
        }
        const exercise = await insertExercise(tx, { name, kind: parsedKind.data });
        created.push(exercise);
        found.push(exercise);
      }
      return { exercises: found, created };
    });
  }

  async function updateExercise(id: string, patch: ExercisePatch): Promise<Exercise> {
    if (!isUuid(id)) throw new NotFoundError("exercise", id);
    return db.transaction(async (tx) => {
      await lockExercises(tx);
      const existing = await selectExercises(tx);
      const current = existing.find((exercise) => exercise.id === id);
      if (!current) throw new NotFoundError("exercise", id);
      const result = ExerciseSchema.safeParse({
        ...current,
        ...patch,
        id,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      });
      if (!result.success) throw new ValidationError("exercise", result.error);
      assertNameFree(existing, result.data.name, id);
      // A parallel delete takes no lock: check the row was really still there (review of #432).
      const updated = await tx
        .update(exercises)
        .set({
          name: result.data.name,
          kind: result.data.kind,
          updatedAt: new Date(result.data.updatedAt),
        })
        .where(and(live, eq(exercises.id, id)))
        .returning({ id: exercises.id });
      if (updated.length === 0) throw new NotFoundError("exercise", id);
      return result.data;
    });
  }

  /**
   * Soft delete only: sets of earlier workouts keep pointing at the row, so old trainings
   * stay readable; the exercise just leaves the picker.
   */
  async function deleteExercise(id: string): Promise<void> {
    if (!isUuid(id)) throw new NotFoundError("exercise", id);
    const now = new Date();
    const deleted = await db
      .update(exercises)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(live, eq(exercises.id, id)))
      .returning({ id: exercises.id });
    if (deleted.length === 0) throw new NotFoundError("exercise", id);
  }

  return {
    getExercises,
    listExerciseChanges,
    getExercise,
    createExercise,
    ensureExercises,
    updateExercise,
    deleteExercise,
  };
}
