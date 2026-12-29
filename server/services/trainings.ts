import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { normalizeTrainingName } from "@/lib/domain/trainingNames";
import {
  NewTrainingSchema,
  TrainingSchema,
  WorkoutSchema,
  type NewTraining,
  type Training,
  type TrainingExercise,
  type TrainingPatch,
  type Workout,
  type WorkoutSet,
} from "@/lib/types/training";
import { trainingExercises, trainings, workouts } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import type { ServiceContext } from "@/server/services/context";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import {
  parseRows,
  rowToTraining,
  trainingExerciseToRow,
  trainingToRow,
  workoutToRow,
} from "@/server/services/mappers";
import { checkExerciseIds, isUuid, lockUserScope } from "@/server/services/shared";
import { insertSets, withSets } from "@/server/services/workouts";

/** How many completed sessions a training shows (decision 2 of the own-trainings plan). */
export const TRAINING_SESSIONS_DEFAULT = 10;
/** Most sessions `getTrainingWorkouts` returns. */
export const TRAINING_SESSIONS_MAX = 50;

/**
 * Assigning a session to a training is no change of the session: without this, `$onUpdate`
 * would stamp it and the training sync would read every assigned session again (#513).
 */
const KEEP_UPDATED_AT = { updatedAt: sql`${workouts.updatedAt}` };

type WeightRow = { exerciseId: string; weightKg: number | null; weightChangedAt: Date | null };

/** Services for the user's own trainings (#570): the plans sessions are started from. */
export function trainingServices(ctx: ServiceContext) {
  const { db, userId, source } = ctx;
  const live = and(eq(trainings.userId, userId), isNull(trainings.deletedAt));
  const liveWorkouts = and(eq(workouts.userId, userId), isNull(workouts.deletedAt));

  /** Names are unique and a training has one open session: writes run one after another. */
  const lockTrainings = (tx: Database) => lockUserScope(tx, "trainings", userId);

  /** Trainings with their exercises and open session, oldest first. */
  async function selectTrainings(tx: Database, where?: SQL): Promise<Training[]> {
    const rows = await tx
      .select()
      .from(trainings)
      .where(where ? and(live, where) : live)
      .orderBy(asc(trainings.createdAt), asc(trainings.id));
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const exerciseRows = await tx
      .select()
      .from(trainingExercises)
      .where(inArray(trainingExercises.trainingId, ids))
      .orderBy(asc(trainingExercises.position));
    const open = await tx
      .select({ id: workouts.id, trainingId: workouts.trainingId })
      .from(workouts)
      .where(and(liveWorkouts, eq(workouts.status, "draft"), inArray(workouts.trainingId, ids)))
      .orderBy(desc(workouts.createdAt), asc(workouts.id));
    const mapped = rows.map((row) =>
      rowToTraining(
        row,
        exerciseRows.filter((exercise) => exercise.trainingId === row.id),
        open.find((workout) => workout.trainingId === row.id)?.id ?? null,
      ),
    );
    return parseRows(TrainingSchema, "training", mapped);
  }

  async function findTraining(tx: Database, id: string): Promise<Training> {
    if (!isUuid(id)) throw new NotFoundError("training", id);
    const [training] = await selectTrainings(tx, eq(trainings.id, id));
    if (!training) throw new NotFoundError("training", id);
    return training;
  }

  /** Reads the names straight from the table: `selectTrainings` would skip an invalid row. */
  async function assertNameFree(tx: Database, name: string, exceptId?: string): Promise<void> {
    const key = normalizeTrainingName(name);
    const rows = await tx
      .select({ id: trainings.id, name: trainings.name })
      .from(trainings)
      .where(live);
    const clash = rows.find(
      (row) => row.id !== exceptId && normalizeTrainingName(row.name) === key,
    );
    if (clash) {
      throw new ValidationError("training", [
        { path: "name", message: `A training named "${clash.name}" already exists` },
      ]);
    }
  }

  function parseTraining(candidate: unknown): Training {
    const result = TrainingSchema.safeParse(candidate);
    if (!result.success) throw new ValidationError("training", result.error);
    return result.data;
  }

  const weightRows = (tx: Database, trainingId: string): Promise<WeightRow[]> =>
    tx
      .select({
        exerciseId: trainingExercises.exerciseId,
        weightKg: trainingExercises.weightKg,
        weightChangedAt: trainingExercises.weightChangedAt,
      })
      .from(trainingExercises)
      .where(eq(trainingExercises.trainingId, trainingId));

  /** Stores the list; an exercise that keeps its weight also keeps the time it was set (#573). */
  async function insertExercises(
    tx: Database,
    training: Training,
    before: WeightRow[] = [],
  ): Promise<void> {
    if (training.exercises.length === 0) return;
    const now = new Date(training.updatedAt);
    const changedAt = ({ exerciseId, weightKg }: TrainingExercise) => {
      const same = before.find((b) => b.exerciseId === exerciseId && b.weightKg === weightKg);
      return same ? same.weightChangedAt : now;
    };
    await tx.insert(trainingExercises).values(
      training.exercises.map((exercise, i) => ({
        ...trainingExerciseToRow(training.id, i, exercise),
        weightChangedAt: changedAt(exercise),
      })),
    );
  }

  /**
   * Completed sessions with the training's name that belong to no training yet join it and take
   * over its warm-up mark. Only a session whose mark changes is new to the feed (#615).
   */
  async function assignWorkouts(tx: Database, training: Training): Promise<void> {
    const key = normalizeTrainingName(training.name);
    const free = await tx
      .select({ id: workouts.id, title: workouts.title })
      .from(workouts)
      .where(and(liveWorkouts, eq(workouts.status, "completed"), isNull(workouts.trainingId)));
    const ids = free
      .filter((row) => row.title !== null && normalizeTrainingName(row.title) === key)
      .map((row) => row.id);
    if (ids.length === 0) return;
    await tx
      .update(workouts)
      .set({
        trainingId: training.id,
        isWarmup: training.isWarmup,
        updatedAt: sql`case when ${workouts.isWarmup} = ${training.isWarmup} then ${workouts.updatedAt} else ${training.updatedAt}::timestamptz end`,
      })
      .where(and(liveWorkouts, isNull(workouts.trainingId), inArray(workouts.id, ids)));
  }

  /** Gives every session of the training its warm-up mark; the feed delivers them again (#615). */
  async function markSessions(tx: Database, { id, isWarmup, updatedAt }: Training): Promise<void> {
    await tx
      .update(workouts)
      .set({ isWarmup, updatedAt: new Date(updatedAt) })
      .where(and(liveWorkouts, eq(workouts.trainingId, id)));
  }

  /** The training's completed sessions, latest day first, then latest completion. */
  async function completedWorkouts(tx: Database, id: string, limit: number): Promise<Workout[]> {
    const rows = await tx
      .select()
      .from(workouts)
      .where(and(liveWorkouts, eq(workouts.status, "completed"), eq(workouts.trainingId, id)))
      .orderBy(desc(workouts.date), desc(workouts.completedAt), asc(workouts.id))
      .limit(limit);
    return withSets(tx, rows);
  }

  async function getTrainings(): Promise<Training[]> {
    return selectTrainings(db);
  }

  async function createTraining(input: NewTraining): Promise<Training> {
    const parsed = NewTrainingSchema.safeParse(input);
    if (!parsed.success) throw new ValidationError("training", parsed.error);
    const now = new Date().toISOString();
    const training = parseTraining({
      ...parsed.data,
      id: crypto.randomUUID(),
      openWorkoutId: null,
      createdAt: now,
      updatedAt: now,
    });
    return db.transaction(async (tx) => {
      await lockTrainings(tx);
      await assertNameFree(tx, training.name);
      await checkExerciseIds(tx, userId, training.exercises, {
        entity: "training",
        path: "exercises",
      });
      await tx.insert(trainings).values(trainingToRow(training, { userId, source }));
      await insertExercises(tx, training);
      await assignWorkouts(tx, training);
      return training;
    });
  }

  /**
   * Applies `patch`; given `exercises` replace the whole list. Sessions stay as they are, except
   * for the warm-up mark: changing it also changes them (#615).
   */
  async function updateTraining(id: string, patch: TrainingPatch): Promise<Training> {
    return db.transaction(async (tx) => {
      await lockTrainings(tx);
      const current = await findTraining(tx, id);
      const given = Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      );
      const next = parseTraining({
        ...current,
        ...given,
        // The stored id: `id` may be written in upper case.
        id: current.id,
        openWorkoutId: current.openWorkoutId,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      });
      await assertNameFree(tx, next.name, next.id);
      // Sessions before the training, like "Delete all data", or the two can deadlock.
      if (next.isWarmup !== current.isWarmup) await markSessions(tx, next);
      const row = trainingToRow(next, { userId, source });
      await tx
        .update(trainings)
        .set({
          name: row.name,
          format: row.format,
          isWarmup: row.isWarmup,
          workS: row.workS,
          restS: row.restS,
          rounds: row.rounds,
          updatedAt: row.updatedAt,
        })
        .where(and(live, eq(trainings.id, next.id)));
      if (patch.exercises !== undefined) {
        await checkExerciseIds(tx, userId, next.exercises, {
          entity: "training",
          path: "exercises",
          alreadyUsed: current.exercises,
        });
        const before = await weightRows(tx, next.id);
        await tx.delete(trainingExercises).where(eq(trainingExercises.trainingId, next.id));
        await insertExercises(tx, next, before);
      }
      if (normalizeTrainingName(next.name) !== normalizeTrainingName(current.name)) {
        await assignWorkouts(tx, next);
      }
      return next;
    });
  }

  /**
   * Soft delete. An open session is discarded with it (#572, 2A: nothing would list it any more).
   * Completed sessions stay and are released, so a new training with the same name can take them
   * over.
   */
  async function deleteTraining(id: string): Promise<void> {
    if (!isUuid(id)) throw new NotFoundError("training", id);
    await db.transaction(async (tx) => {
      await lockTrainings(tx);
      const now = new Date();
      const deleted = await tx
        .update(trainings)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(live, eq(trainings.id, id)))
        .returning({ id: trainings.id });
      if (deleted.length === 0) throw new NotFoundError("training", id);
      await tx
        .update(workouts)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(liveWorkouts, eq(workouts.status, "draft"), eq(workouts.trainingId, id)));
      await tx
        .update(workouts)
        .set({ trainingId: null, ...KEEP_UPDATED_AT })
        .where(and(eq(workouts.userId, userId), eq(workouts.trainingId, id)));
    });
  }

  /**
   * Starts a session on the local day `date`, or returns the open one (`created: false`).
   * The session is a copy: a set per round and exercise with the heaviest weight of the last
   * completed session, or the training's weight when the exercise wasn't in it or its weight was
   * changed in the training since that session was started (#573). Reps start empty: only entered reps count as done.
   */
  async function startTraining(
    id: string,
    { date }: { date: string },
  ): Promise<{ workout: Workout; created: boolean }> {
    return db.transaction(async (tx) => {
      await lockTrainings(tx);
      const training = await findTraining(tx, id);
      if (training.openWorkoutId !== null) {
        const rows = await tx
          .select()
          .from(workouts)
          .where(
            and(
              liveWorkouts,
              eq(workouts.status, "draft"),
              eq(workouts.id, training.openWorkoutId),
            ),
          );
        const [open] = await withSets(tx, rows);
        // Completed or discarded in this moment (neither takes the lock): start a new one.
        if (open) return { workout: open, created: false };
      }
      const [last] = await completedWorkouts(tx, id, 1);
      const now = new Date().toISOString();
      const result = WorkoutSchema.safeParse({
        id: crypto.randomUUID(),
        date,
        title: training.name,
        format: training.format,
        status: "draft",
        isWarmup: training.isWarmup,
        workS: training.workS,
        restS: training.restS,
        rounds: training.rounds,
        durationMin: null,
        notes: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
        sets: startSets(training, last, await weightRows(tx, id)),
      });
      if (!result.success) throw new ValidationError("workout", result.error);
      const row = workoutToRow(result.data, { userId, source });
      await tx.insert(workouts).values({ ...row, trainingId: id });
      await insertSets(tx, result.data.id, result.data.sets);
      return { workout: result.data, created: true };
    });
  }

  /** The training's last completed sessions, newest first. */
  async function getTrainingWorkouts(
    id: string,
    limit = TRAINING_SESSIONS_DEFAULT,
  ): Promise<Workout[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > TRAINING_SESSIONS_MAX) {
      throw new ValidationError("training", [
        { path: "limit", message: `Expected a whole number from 1 to ${TRAINING_SESSIONS_MAX}` },
      ]);
    }
    await findTraining(db, id);
    return completedWorkouts(db, id, limit);
  }

  return {
    getTrainings,
    createTraining,
    updateTraining,
    deleteTraining,
    startTraining,
    getTrainingWorkouts,
  };
}

/** A set per round and exercise, with the weights to start with and empty reps. */
function startSets(
  training: Training,
  last: Workout | undefined,
  planned: WeightRow[],
): WorkoutSet[] {
  const lastWeights = new Map<string, number | null>();
  for (const { exerciseId, weightKg } of last?.sets ?? []) {
    const heaviest = lastWeights.get(exerciseId) ?? null;
    lastWeights.set(
      exerciseId,
      weightKg !== null && (heaviest === null || weightKg > heaviest) ? weightKg : heaviest,
    );
  }
  // A weight changed in the training since the last session was started is newer. Not since it was
  // finished: a change made during the session would be lost, and so would one before an undo.
  const lastStart = last ? new Date(last.createdAt) : null;
  for (const { exerciseId, weightKg, weightChangedAt } of planned) {
    if (weightKg !== null && weightChangedAt && lastStart && weightChangedAt > lastStart) {
      lastWeights.delete(exerciseId);
    }
  }
  return Array.from({ length: training.rounds ?? 1 }, (_, i) =>
    training.exercises.map(({ exerciseId, weightKg }, position) => ({
      exerciseId,
      round: i + 1,
      position,
      reps: null,
      weightKg: lastWeights.has(exerciseId) ? (lastWeights.get(exerciseId) ?? null) : weightKg,
      durationS: null,
      distanceM: null,
    })),
  ).flat();
}
