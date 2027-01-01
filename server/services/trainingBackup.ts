import "server-only";
import { and, asc, eq, getTableColumns, isNull } from "drizzle-orm";
import type { TrainingBackup } from "@/lib/domain/trainingBackup";
import {
  BackupExerciseSchema,
  BackupTrainingSchema,
  BackupWorkoutSchema,
} from "@/lib/types/training";
import { exercises, trainingExercises, trainings, workoutSets, workouts } from "@/server/db/schema";
import type { ServiceContext } from "@/server/services/context";
import { parseRows, rowToExercise, rowToTraining, rowToWorkout } from "@/server/services/mappers";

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

/** The copy of the training data (#636), which the task backup never contains. */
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

  return { exportTrainingData };
}
