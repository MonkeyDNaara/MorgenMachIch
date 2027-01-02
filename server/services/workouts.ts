import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, type SQL } from "drizzle-orm";
import { isBetterSet } from "@/lib/domain/bestSet";
import {
  NewWorkoutSchema,
  WorkoutSchema,
  WorkoutStatusSchema,
  type NewWorkout,
  type ProgressionPoint,
  type Workout,
  type WorkoutPatch,
  type WorkoutSet,
  type WorkoutStatus,
  type WorkoutTemplate,
} from "@/lib/types/training";
import { exercises, workoutSets, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { pagedChanges, type Changes, type FeedPageInput } from "@/server/services/changes";
import type { ServiceContext } from "@/server/services/context";
import { ConflictError, NotFoundError, ValidationError } from "@/server/services/errors";
import {
  parseRows,
  rowToWorkout,
  workoutSetToRow,
  workoutToRow,
  type WorkoutRow,
} from "@/server/services/mappers";
import { checkExerciseIds, isUuid, lockUserScope } from "@/server/services/shared";

/** The rows as workouts with their sets, in the order given. */
export async function withSets(tx: Database, rows: WorkoutRow[]): Promise<Workout[]> {
  if (rows.length === 0) return [];
  const setRows = await tx
    .select()
    .from(workoutSets)
    .where(
      inArray(
        workoutSets.workoutId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(workoutSets.round), asc(workoutSets.position));
  const mapped = rows.map((row) =>
    rowToWorkout(
      row,
      setRows.filter((set) => set.workoutId === row.id),
    ),
  );
  return parseRows(WorkoutSchema, "workout", mapped);
}

export async function insertSets(
  tx: Database,
  workoutId: string,
  sets: WorkoutSet[],
): Promise<void> {
  if (sets.length === 0) return;
  await tx.insert(workoutSets).values(sets.map((set) => workoutSetToRow(workoutId, set)));
}

export type WorkoutFilter = { status?: WorkoutStatus };

/** Most points `getProgression` returns. */
export const PROGRESSION_LIMIT_MAX = 50;

/** Workout services (#507): trainings with their sets, completion, templates and progression. */
export function workoutServices(ctx: ServiceContext) {
  const { db, userId, source } = ctx;
  const live = and(eq(workouts.userId, userId), isNull(workouts.deletedAt));

  /** Workouts with their sets, newest day first. */
  async function selectWorkouts(tx: Database, where?: SQL): Promise<Workout[]> {
    const rows = await tx
      .select()
      .from(workouts)
      .where(where ? and(live, where) : live)
      .orderBy(desc(workouts.date), desc(workouts.createdAt), asc(workouts.id));
    return withSets(tx, rows);
  }

  async function findWorkout(tx: Database, id: string): Promise<Workout> {
    if (!isUuid(id)) throw new NotFoundError("workout", id);
    const [workout] = await selectWorkouts(tx, eq(workouts.id, id));
    if (!workout) throw new NotFoundError("workout", id);
    return workout;
  }

  /** Makes a parallel change of the same workout wait, so the next read sees what it stored (#601). */
  async function lockWorkout(tx: Database, id: string): Promise<void> {
    if (!isUuid(id)) return;
    await tx
      .select({ id: workouts.id })
      .from(workouts)
      .where(and(live, eq(workouts.id, id)))
      .for("update");
  }

  const checkWorkoutExercises = (tx: Database, sets: WorkoutSet[], before: WorkoutSet[] = []) =>
    checkExerciseIds(tx, userId, sets, { entity: "workout", path: "sets", alreadyUsed: before });

  /** Validates the whole workout as it will be stored; a failure names the field. */
  function parseWorkout(candidate: unknown): Workout {
    const result = WorkoutSchema.safeParse(candidate);
    if (!result.success) throw new ValidationError("workout", result.error);
    return result.data;
  }

  async function getWorkouts(filter: WorkoutFilter = {}): Promise<Workout[]> {
    return selectWorkouts(db, statusWhere(filter));
  }

  async function getWorkout(id: string): Promise<Workout | undefined> {
    if (!isUuid(id)) return undefined;
    const [workout] = await selectWorkouts(db, eq(workouts.id, id));
    return workout;
  }

  /** Changes feed: workouts changed or deleted after `updatedSince` (the check-in sync, #513). */
  async function listWorkoutChanges(
    updatedSince: string,
    now: Date = new Date(),
    filter: WorkoutFilter = {},
    page: FeedPageInput = {},
  ): Promise<Changes<Workout>> {
    return pagedChanges({
      db,
      table: workouts,
      userId,
      updatedSince,
      now,
      page,
      liveWhere: statusWhere(filter),
      load: (where) => selectWorkouts(db, where),
    });
  }

  async function createWorkout(input: NewWorkout): Promise<Workout> {
    const parsed = NewWorkoutSchema.safeParse(input);
    if (!parsed.success) throw new ValidationError("workout", parsed.error);
    // App clock, like every other `updated_at` a changes feed compares against (#456).
    const now = new Date().toISOString();
    const workout = parseWorkout({
      ...parsed.data,
      id: crypto.randomUUID(),
      status: "draft",
      isWarmup: false,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    return db.transaction(async (tx) => {
      // The same lock as the import (#637): it would delete the exercises under a new session.
      await lockUserScope(tx, "trainings", userId);
      await checkWorkoutExercises(tx, workout.sets);
      await tx.insert(workouts).values(workoutToRow(workout, { userId, source }));
      await insertSets(tx, workout.id, workout.sets);
      return workout;
    });
  }

  /** Applies `patch`; given `sets` replace all sets in the same transaction (autosave). */
  async function updateWorkout(id: string, patch: WorkoutPatch): Promise<Workout> {
    return db.transaction(async (tx) => {
      await lockWorkout(tx, id);
      const current = await findWorkout(tx, id);
      const next = parseWorkout({
        ...current,
        ...withoutUndefined(patch),
        id,
        status: current.status,
        isWarmup: current.isWarmup,
        completedAt: current.completedAt,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      });
      if (patch.sets !== undefined) {
        await checkWorkoutExercises(tx, next.sets, current.sets);
      }
      const row = workoutToRow(next, { userId, source });
      const updated = await tx
        .update(workouts)
        .set({
          date: row.date,
          title: row.title,
          format: row.format,
          workS: row.workS,
          restS: row.restS,
          rounds: row.rounds,
          durationMin: row.durationMin,
          notes: row.notes,
          updatedAt: row.updatedAt,
        })
        .where(and(live, eq(workouts.id, id)))
        .returning({ id: workouts.id });
      if (updated.length === 0) throw new NotFoundError("workout", id);
      if (patch.sets !== undefined) {
        await tx.delete(workoutSets).where(eq(workoutSets.workoutId, id));
        await insertSets(tx, id, next.sets);
      }
      return next;
    });
  }

  /**
   * Marks the workout completed; completing a completed one returns it unchanged. `date` is the
   * local day the training counts for (#559) — only the client knows it; without one the
   * workout keeps its day.
   */
  async function completeWorkout(id: string, options: { date?: string } = {}): Promise<Workout> {
    return db.transaction(async (tx) => {
      await lockWorkout(tx, id);
      const current = await findWorkout(tx, id);
      if (current.status === "completed") return current;
      const now = new Date();
      const next = parseWorkout({
        ...current,
        date: options.date ?? current.date,
        status: "completed",
        completedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      const updated = await tx
        .update(workouts)
        .set({ date: next.date, status: "completed", completedAt: now, updatedAt: now })
        .where(and(live, eq(workouts.id, id)))
        .returning({ id: workouts.id });
      if (updated.length === 0) throw new NotFoundError("workout", id);
      return next;
    });
  }

  /**
   * Undo of "Mark as completed" (#433): a completed workout becomes a draft again, with no
   * completion time. A draft is returned unchanged. The feed shows the change like any other.
   * Refused while another session of its training is open (#573): a training has one open session.
   */
  async function reopenWorkout(id: string): Promise<Workout> {
    return db.transaction(async (tx) => {
      // The same lock as "Start", so the two can't open a session each at the same time.
      await lockUserScope(tx, "trainings", userId);
      const current = await findWorkout(tx, id);
      if (current.status === "draft") return current;
      const [{ trainingId }] = await tx
        .select({ trainingId: workouts.trainingId })
        .from(workouts)
        .where(eq(workouts.id, id));
      if (trainingId !== null) {
        const open = await tx
          .select({ id: workouts.id })
          .from(workouts)
          .where(and(live, eq(workouts.status, "draft"), eq(workouts.trainingId, trainingId)))
          .limit(1);
        if (open.length > 0) {
          throw new ConflictError(
            "Another session of this training is open. Finish or discard it first.",
          );
        }
      }
      const now = new Date();
      const updated = await tx
        .update(workouts)
        .set({ status: "draft", completedAt: null, updatedAt: now })
        .where(and(live, eq(workouts.id, id)))
        .returning({ id: workouts.id });
      if (updated.length === 0) throw new NotFoundError("workout", id);
      return { ...current, status: "draft", completedAt: null, updatedAt: now.toISOString() };
    });
  }

  /** Soft delete; with `draftOnly` ("Discard", #573) a completed workout is refused and stays. */
  async function deleteWorkout(id: string, { draftOnly = false } = {}): Promise<void> {
    if (!isUuid(id)) throw new NotFoundError("workout", id);
    const now = new Date();
    const deleted = await db
      .update(workouts)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(live, eq(workouts.id, id), draftOnly ? eq(workouts.status, "draft") : undefined))
      .returning({ id: workouts.id });
    if (deleted.length > 0) return;
    if (draftOnly) {
      await findWorkout(db, id); // gone → not found
      throw new ConflictError("This session is already finished, so it stays.");
    }
    throw new NotFoundError("workout", id);
  }

  /** "Repeat last training": an unsaved draft shape built from workout `id`. */
  async function templateFrom(id: string): Promise<WorkoutTemplate> {
    const earlier = await findWorkout(db, id);
    return {
      title: earlier.title,
      format: earlier.format,
      workS: earlier.workS,
      restS: earlier.restS,
      rounds: earlier.rounds,
      sourceWorkoutId: earlier.id,
      sets: earlier.sets.map((set) => ({ ...set, reps: null, lastReps: set.reps })),
    };
  }

  /**
   * The most recent completed workout (latest day, then latest completion), optionally the
   * last one with this title (trimmed, case ignored) — what "Repeat last" starts from.
   */
  async function lastWorkout(options: { title?: string } = {}): Promise<Workout | undefined> {
    const completed = await selectWorkouts(db, eq(workouts.status, "completed"));
    const wanted = options.title?.trim().toLowerCase();
    const matching = wanted
      ? completed.filter((w) => w.title?.trim().toLowerCase() === wanted)
      : completed;
    return [...matching].sort(
      (a, b) =>
        b.date.localeCompare(a.date) || (b.completedAt ?? "").localeCompare(a.completedAt ?? ""),
    )[0];
  }

  /**
   * Top set per completed workout for one exercise (max weight, then max reps), oldest first,
   * the last `limit` workouts. Sets without reps (#574) and warm-ups (#615) don't count. Another user's or an unknown exercise is not found.
   */
  async function getProgression(exerciseId: string, limit = 10): Promise<ProgressionPoint[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > PROGRESSION_LIMIT_MAX) {
      throw new ValidationError("progression", [
        { path: "limit", message: `Expected a whole number from 1 to ${PROGRESSION_LIMIT_MAX}` },
      ]);
    }
    if (!isUuid(exerciseId)) throw new NotFoundError("exercise", exerciseId);
    const [owned] = await db
      .select({ id: exercises.id })
      .from(exercises)
      .where(and(eq(exercises.userId, userId), eq(exercises.id, exerciseId)));
    if (!owned) throw new NotFoundError("exercise", exerciseId);

    const rows = await db
      .select({
        workoutId: workouts.id,
        date: workouts.date,
        completedAt: workouts.completedAt,
        weightKg: workoutSets.weightKg,
        reps: workoutSets.reps,
      })
      .from(workoutSets)
      .innerJoin(workouts, eq(workouts.id, workoutSets.workoutId))
      .where(
        and(
          live,
          eq(workouts.status, "completed"),
          eq(workouts.isWarmup, false),
          eq(workoutSets.exerciseId, exerciseId),
          // Start fills in the weight, so a skipped set has a weight but no reps (#574).
          isNotNull(workoutSets.reps),
        ),
      );

    const top = new Map<string, ProgressionPoint & { completedAt: Date | null }>();
    for (const row of rows) {
      const best = top.get(row.workoutId);
      if (!best || isBetterSet(row, best)) {
        top.set(row.workoutId, { ...row });
      }
    }
    return [...top.values()]
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          (a.completedAt?.getTime() ?? 0) - (b.completedAt?.getTime() ?? 0),
      )
      .slice(-limit)
      .map(({ workoutId, date, weightKg, reps }) => ({ workoutId, date, weightKg, reps }));
  }

  return {
    getWorkouts,
    getWorkout,
    listWorkoutChanges,
    createWorkout,
    updateWorkout,
    completeWorkout,
    reopenWorkout,
    deleteWorkout,
    templateFrom,
    lastWorkout,
    getProgression,
  };
}

function statusWhere(filter: WorkoutFilter): SQL | undefined {
  if (filter.status === undefined) return undefined;
  const parsed = WorkoutStatusSchema.safeParse(filter.status);
  if (!parsed.success)
    throw new ValidationError("workout", [{ path: "status", message: "Unknown status" }]);
  return eq(workouts.status, parsed.data);
}

/** `{ title: undefined }` must not overwrite a field (it would fail validation as "required"). */
function withoutUndefined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}
