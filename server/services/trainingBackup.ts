import "server-only";
import { and, asc, eq, getTableColumns, isNull } from "drizzle-orm";
import type { TrainingBackup, TrainingBackupData } from "@/lib/domain/trainingBackup";
import {
  BackupExerciseSchema,
  BackupTrainingSchema,
  BackupWorkoutSchema,
} from "@/lib/types/training";
import {
  appSettings,
  exercises,
  trainingExercises,
  trainings,
  workoutSets,
  workouts,
} from "@/server/db/schema";
import type { TrainingCounts } from "@/server/services/backup";
import type { ServiceContext } from "@/server/services/context";
import { ValidationError } from "@/server/services/errors";
import {
  exerciseToRow,
  parseRows,
  rowToExercise,
  rowToTraining,
  rowToWorkout,
  trainingExerciseToRow,
  trainingToRow,
  workoutSetToRow,
  workoutToRow,
} from "@/server/services/mappers";
import { chunks, lockUserScope } from "@/server/services/shared";

/** The rows per parent id, in the order given. */
function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

/** Export (#636) and import (#637) of the training data, which the task backup never contains. */
export function trainingBackupServices(ctx: ServiceContext) {
  const { db, userId } = ctx;

  /**
   * All trainings, exercises and sessions that aren't deleted, an open session included, oldest
   * first. A deleted exercise comes along while something in the file uses it, or its sets would
   * point at nothing. A row that breaks today's rules is left out and counted in `skipped`. One repeatable-read transaction, so the tables are a consistent snapshot.
   */
  async function exportTrainingData(): Promise<TrainingBackup> {
    return db.transaction(
      async (tx) => {
        const liveTrainings = and(eq(trainings.userId, userId), isNull(trainings.deletedAt));
        const liveWorkouts = and(eq(workouts.userId, userId), isNull(workouts.deletedAt));

        const trainingRows = await tx
          .select()
          .from(trainings)
          .where(liveTrainings)
          .orderBy(asc(trainings.createdAt), asc(trainings.id));
        const plannedRows = await tx
          .select(getTableColumns(trainingExercises))
          .from(trainingExercises)
          .innerJoin(trainings, eq(trainings.id, trainingExercises.trainingId))
          .where(liveTrainings)
          .orderBy(asc(trainingExercises.position));
        const workoutRows = await tx
          .select()
          .from(workouts)
          .where(liveWorkouts)
          .orderBy(asc(workouts.date), asc(workouts.createdAt), asc(workouts.id));
        const setRows = await tx
          .select(getTableColumns(workoutSets))
          .from(workoutSets)
          .innerJoin(workouts, eq(workouts.id, workoutSets.workoutId))
          .where(liveWorkouts)
          .orderBy(asc(workoutSets.round), asc(workoutSets.position));
        const exerciseRows = await tx
          .select()
          .from(exercises)
          .where(eq(exercises.userId, userId))
          .orderBy(asc(exercises.createdAt), asc(exercises.id));

        const planned = groupBy(plannedRows, (row) => row.trainingId);
        const sets = groupBy(setRows, (row) => row.workoutId);
        const usedIds = new Set([...plannedRows, ...setRows].map((row) => row.exerciseId));

        const keptExercises = exerciseRows.filter(
          (row) => row.deletedAt === null || usedIds.has(row.id),
        );
        const data = {
          exercises: parseRows(
            BackupExerciseSchema,
            "exercise",
            keptExercises.map((row) => ({
              ...rowToExercise(row),
              deletedAt: row.deletedAt?.toISOString() ?? null,
            })),
          ),
          trainings: parseRows(
            BackupTrainingSchema,
            "training",
            trainingRows.map((row) => {
              const rows = planned.get(row.id) ?? [];
              const training = rowToTraining(row, rows, null);
              return {
                ...training,
                exercises: training.exercises.map((exercise, i) => ({
                  ...exercise,
                  weightChangedAt: rows[i].weightChangedAt?.toISOString() ?? null,
                })),
              };
            }),
          ),
          workouts: parseRows(
            BackupWorkoutSchema,
            "workout",
            workoutRows.map((row) => ({
              ...rowToWorkout(row, sets.get(row.id) ?? []),
              trainingId: row.trainingId,
            })),
          ),
        };
        // A session never names a training that isn't in the file (deleted or left out).
        const trainingIds = new Set(data.trainings.map((training) => training.id));
        const linked = data.workouts.map((workout) =>
          workout.trainingId === null || trainingIds.has(workout.trainingId)
            ? workout
            : { ...workout, trainingId: null },
        );
        return {
          data: { ...data, workouts: linked },
          skipped: {
            exercises: keptExercises.length - data.exercises.length,
            trainings: trainingRows.length - data.trainings.length,
            workouts: workoutRows.length - data.workouts.length,
          },
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  /**
   * Replaces all training data with `data` in one transaction, which must come from
   * `parseTrainingBackup` (#637), and answers the counts. Ids stay the same: the fitness sync knows a session by its id.
   *
   * Locks: the settings row first, like "Delete all data", which would deadlock otherwise; then
   * the two locks of every write that creates a session or names a training or exercise. Saving or
   * finishing a session takes neither: from a stale tab it lands on the restored session.
   */
  async function importTrainingData(data: TrainingBackupData): Promise<TrainingCounts> {
    const owner = { userId, source: "import" as const };
    const exerciseRows = data.exercises.map((exercise) => ({
      ...exerciseToRow(exercise, owner),
      deletedAt: exercise.deletedAt ? new Date(exercise.deletedAt) : null,
    }));
    const trainingRows = data.trainings.map((training) =>
      trainingToRow({ ...training, openWorkoutId: null }, owner),
    );
    const plannedRows = data.trainings.flatMap((training) =>
      training.exercises.map((exercise, i) => ({
        ...trainingExerciseToRow(training.id, i, exercise),
        weightChangedAt: exercise.weightChangedAt ? new Date(exercise.weightChangedAt) : null,
      })),
    );
    const workoutRows = data.workouts.map((workout) => ({
      ...workoutToRow(workout, owner),
      trainingId: workout.trainingId,
    }));
    const setRows = data.workouts.flatMap((workout) =>
      workout.sets.map((set) => workoutSetToRow(workout.id, set)),
    );

    await db.transaction(async (tx) => {
      await tx
        .select({ userId: appSettings.userId })
        .from(appSettings)
        .where(eq(appSettings.userId, userId))
        .for("update");
      await lockUserScope(tx, "trainings", userId);
      await lockUserScope(tx, "exercises", userId);

      // Sets and the exercises of a training cascade.
      await tx.delete(workouts).where(eq(workouts.userId, userId));
      await tx.delete(trainings).where(eq(trainings.userId, userId));
      await tx.delete(exercises).where(eq(exercises.userId, userId));

      // Own rows are gone, so an id that still exists is another account's: refuse, don't say whose.
      const assertAll = (inserted: unknown[], rows: unknown[]) => {
        if (inserted.length === rows.length) return;
        throw new ValidationError("training file", [
          { path: "", message: "The file has an id that can't be used in this account." },
        ]);
      };
      for (const rows of chunks(exerciseRows)) {
        const inserted = tx.insert(exercises).values(rows).onConflictDoNothing();
        assertAll(await inserted.returning({ id: exercises.id }), rows);
      }
      for (const rows of chunks(trainingRows)) {
        const inserted = tx.insert(trainings).values(rows).onConflictDoNothing();
        assertAll(await inserted.returning({ id: trainings.id }), rows);
      }
      for (const rows of chunks(workoutRows)) {
        const inserted = tx.insert(workouts).values(rows).onConflictDoNothing();
        assertAll(await inserted.returning({ id: workouts.id }), rows);
      }
      for (const rows of chunks(plannedRows)) await tx.insert(trainingExercises).values(rows);
      for (const rows of chunks(setRows)) await tx.insert(workoutSets).values(rows);

      // Last, so no feed gets a cursor after it that still read the old data (#412).
      await tx
        .update(appSettings)
        .set({ trainingResetAt: new Date() })
        .where(eq(appSettings.userId, userId));
    });
    // Not read again: a failed read would report an import that is already saved as failed.
    return {
      trainings: data.trainings.length,
      workouts: data.workouts.length,
      exercises: data.exercises.filter((exercise) => exercise.deletedAt === null).length,
    };
  }

  return { exportTrainingData, importTrainingData };
}
