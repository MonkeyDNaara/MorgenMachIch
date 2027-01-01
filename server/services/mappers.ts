import "server-only";
import type { ZodType } from "zod";
import { keysBetween } from "@/lib/domain/orderKey";
import type { DashboardEntry } from "@/lib/types/dashboard";
import type { AppSettings, Label, Subtask, Task, TaskSeries } from "@/lib/types";
import type {
  Exercise,
  Training,
  TrainingExercise,
  Workout,
  WorkoutSet,
} from "@/lib/types/training";
import { loggableIssues } from "@/server/db/loggableIssues";
import type {
  appSettings,
  dashboardEntries,
  exercises,
  labels,
  subtasks,
  taskSeries,
  tasks,
  trainingExercises,
  trainings,
  workoutSets,
  workouts,
} from "@/server/db/schema";

/**
 * Row ↔ API object mapping (#404). Rows and API objects differ on purpose (#307):
 * dates are `Date` vs ISO strings, `notes` is `null` vs missing, labels live in join
 * tables and subtasks in their own table. The Zod schemas in `lib/types` stay the
 * contract; these functions are the only place that knows both shapes.
 */

export type TaskRow = typeof tasks.$inferSelect;
export type TaskInsert = typeof tasks.$inferInsert;
export type SubtaskRow = typeof subtasks.$inferSelect;
export type SubtaskInsert = typeof subtasks.$inferInsert;
export type LabelRow = typeof labels.$inferSelect;
export type LabelInsert = typeof labels.$inferInsert;
export type SeriesRow = typeof taskSeries.$inferSelect;
export type SeriesInsert = typeof taskSeries.$inferInsert;
export type SettingsRow = typeof appSettings.$inferSelect;
export type SettingsInsert = typeof appSettings.$inferInsert;

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date ? date.toISOString() : null);
const dateOrNull = (value: string | null) => (value ? new Date(value) : null);
/** Cleared notes arrive as `""` and are stored as no notes (#564). */
export const notesOrNull = (notes: string | undefined) => notes || null;
/** `notes` is optional in the API and nullable in the database. */
const withNotes = <T extends object>(object: T, notes: string | null) =>
  notes === null ? object : { ...object, notes };

/* ── Tasks + subtasks ── */

export function rowToTask(row: TaskRow, labelIds: string[], subtaskRows: SubtaskRow[]): Task {
  const subtasks: Subtask[] = [...subtaskRows]
    // Byte-wise like the database's COLLATE "C" (never localeCompare).
    .sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0))
    .map(({ id, title, done }) => ({ id, title, done }));
  return withNotes(
    {
      id: row.id,
      title: row.title,
      status: row.status,
      priority: row.priority,
      dueDate: isoOrNull(row.dueDate),
      allDay: row.allDay,
      labelIds,
      subtasks,
      seriesId: row.seriesId,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
      completedAt: isoOrNull(row.completedAt),
      sortOrder: row.sortOrder,
    },
    row.notes,
  );
}

/**
 * The `tasks` row for a Task. `occurrenceDate` (the local day of a series occurrence)
 * comes from the caller, because only it knows the user's time zone (#312).
 */
export function taskToRow(
  task: Task,
  owner: { userId: string; source: TaskInsert["source"] },
  occurrenceDate: string | null = null,
): TaskInsert {
  return {
    id: task.id,
    userId: owner.userId,
    seriesId: task.seriesId,
    title: task.title,
    notes: notesOrNull(task.notes),
    status: task.status,
    priority: task.priority,
    dueDate: dateOrNull(task.dueDate),
    allDay: task.allDay,
    completedAt: dateOrNull(task.completedAt),
    occurrenceDate,
    sortOrder: task.sortOrder,
    createdAt: new Date(task.createdAt),
    updatedAt: new Date(task.updatedAt),
    source: owner.source,
  };
}

/** Subtask rows in list order: fresh fractional keys keep the order the array has. */
export function subtasksToRows(taskId: string, userId: string, list: Subtask[]): SubtaskInsert[] {
  const keys = keysBetween(null, null, list.length);
  return list.map((subtask, index) => ({
    id: subtask.id,
    taskId,
    userId,
    title: subtask.title,
    done: subtask.done,
    sortOrder: keys[index],
  }));
}

/* ── Labels ── */

export function rowToLabel(row: LabelRow): Label {
  return {
    id: row.id,
    name: row.name,
    color: row.color as Label["color"],
    createdAt: iso(row.createdAt),
  };
}

export function labelToRow(
  label: Label,
  owner: { userId: string; source: LabelInsert["source"] },
): LabelInsert {
  return {
    id: label.id,
    userId: owner.userId,
    name: label.name,
    color: label.color,
    createdAt: new Date(label.createdAt),
    source: owner.source,
  };
}

/* ── Exercises (#432) ── */

export type ExerciseRow = typeof exercises.$inferSelect;
export type ExerciseInsert = typeof exercises.$inferInsert;

export function rowToExercise(row: ExerciseRow): Exercise {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function exerciseToRow(
  exercise: Exercise,
  owner: { userId: string; source: ExerciseInsert["source"] },
): ExerciseInsert {
  return {
    id: exercise.id,
    userId: owner.userId,
    name: exercise.name,
    kind: exercise.kind,
    createdAt: new Date(exercise.createdAt),
    updatedAt: new Date(exercise.updatedAt),
    source: owner.source,
  };
}

/* ── Workouts (#507) ── */

export type WorkoutRow = typeof workouts.$inferSelect;
export type WorkoutInsert = typeof workouts.$inferInsert;
export type WorkoutSetRow = typeof workoutSets.$inferSelect;
export type WorkoutSetInsert = typeof workoutSets.$inferInsert;

export function rowToWorkoutSet(row: WorkoutSetRow): WorkoutSet {
  return {
    exerciseId: row.exerciseId,
    round: row.round,
    position: row.position,
    reps: row.reps,
    weightKg: row.weightKg,
    durationS: row.durationS,
    distanceM: row.distanceM,
  };
}

/** `sets` = this workout's set rows, already in round/position order. */
export function rowToWorkout(row: WorkoutRow, sets: WorkoutSetRow[]): Workout {
  return {
    id: row.id,
    date: row.date,
    title: row.title,
    format: row.format,
    status: row.status,
    isWarmup: row.isWarmup,
    workS: row.workS,
    restS: row.restS,
    rounds: row.rounds,
    durationMin: row.durationMin,
    notes: row.notes,
    completedAt: isoOrNull(row.completedAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    sets: sets.map(rowToWorkoutSet),
  };
}

export function workoutToRow(
  workout: Workout,
  owner: { userId: string; source: WorkoutInsert["source"] },
): WorkoutInsert {
  return {
    id: workout.id,
    userId: owner.userId,
    date: workout.date,
    title: workout.title,
    format: workout.format,
    status: workout.status,
    isWarmup: workout.isWarmup,
    workS: workout.workS,
    restS: workout.restS,
    rounds: workout.rounds,
    durationMin: workout.durationMin,
    notes: workout.notes,
    completedAt: workout.completedAt ? new Date(workout.completedAt) : null,
    createdAt: new Date(workout.createdAt),
    updatedAt: new Date(workout.updatedAt),
    source: owner.source,
  };
}

export function workoutSetToRow(workoutId: string, set: WorkoutSet): WorkoutSetInsert {
  return { id: crypto.randomUUID(), workoutId, ...set };
}

/* ── Trainings (#570) ── */

export type TrainingRow = typeof trainings.$inferSelect;
export type TrainingInsert = typeof trainings.$inferInsert;
export type TrainingExerciseRow = typeof trainingExercises.$inferSelect;
export type TrainingExerciseInsert = typeof trainingExercises.$inferInsert;

/** `exerciseRows` = this training's exercises, already in order. */
export function rowToTraining(
  row: TrainingRow,
  exerciseRows: TrainingExerciseRow[],
  openWorkoutId: string | null,
): Training {
  return {
    id: row.id,
    name: row.name,
    format: row.format,
    isWarmup: row.isWarmup,
    workS: row.workS,
    restS: row.restS,
    rounds: row.rounds,
    exercises: exerciseRows.map(({ exerciseId, reps, weightKg }) => ({
      exerciseId,
      reps,
      weightKg,
    })),
    openWorkoutId,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function trainingToRow(
  training: Training,
  owner: { userId: string; source: TrainingInsert["source"] },
): TrainingInsert {
  return {
    id: training.id,
    userId: owner.userId,
    name: training.name,
    format: training.format,
    isWarmup: training.isWarmup,
    workS: training.workS,
    restS: training.restS,
    rounds: training.rounds,
    createdAt: new Date(training.createdAt),
    updatedAt: new Date(training.updatedAt),
    source: owner.source,
  };
}

export function trainingExerciseToRow(
  trainingId: string,
  position: number,
  { exerciseId, reps, weightKg }: TrainingExercise,
): TrainingExerciseInsert {
  return { id: crypto.randomUUID(), trainingId, exerciseId, position, reps, weightKg };
}

/* ── Series ── */

export function rowToSeries(row: SeriesRow, labelIds: string[]): TaskSeries {
  return withNotes(
    {
      id: row.id,
      title: row.title,
      priority: row.priority,
      labelIds,
      subtaskTemplate: row.subtaskTemplate,
      recurrence: row.recurrence,
      startDate: iso(row.startDate),
      allDay: row.allDay,
      active: row.active,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    },
    row.notes,
  );
}

export function seriesToRow(
  series: TaskSeries,
  owner: { userId: string; source: SeriesInsert["source"] },
): SeriesInsert {
  return {
    id: series.id,
    userId: owner.userId,
    title: series.title,
    notes: notesOrNull(series.notes),
    priority: series.priority,
    recurrence: series.recurrence,
    startDate: new Date(series.startDate),
    allDay: series.allDay,
    active: series.active,
    subtaskTemplate: series.subtaskTemplate,
    createdAt: new Date(series.createdAt),
    updatedAt: new Date(series.updatedAt),
    source: owner.source,
  };
}

/* ── Settings ── */

/** One row per user replaces the old fixed id "app"; no row yet = defaults. */
export function rowToSettings(row: SettingsRow | undefined): AppSettings {
  if (!row) return { id: "app", statsSince: null };
  return { id: "app", statsSince: isoOrNull(row.statsSince), timeZone: row.timeZone };
}

/** The settings row; the caller makes sure `timeZone` is set (the column is `not null`). */
export function settingsToRow(
  settings: AppSettings & { timeZone: string },
  userId: string,
): SettingsInsert {
  return { userId, statsSince: dateOrNull(settings.statsSince), timeZone: settings.timeZone };
}

/* ── Dashboard entries (#426) ── */

export type DashboardRow = typeof dashboardEntries.$inferSelect;

export function rowToDashboardEntry(row: DashboardRow): DashboardEntry {
  return {
    id: row.id,
    date: row.date,
    kind: row.kind,
    source: row.source,
    title: row.title,
    body: row.body,
    itemKey: row.itemKey,
    reason: row.reason,
    action: row.action,
    taskId: row.taskId,
    state: row.state,
    decidedAt: isoOrNull(row.decidedAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/* ── Reading ── */

/**
 * Validates mapped objects with their Zod schema and skips (with a warning) the ones
 * that fail — one corrupted row must not take down a whole list. The warning names the
 * row's id and the failing fields, never their values (#603).
 */
export function parseRows<T>(schema: ZodType<T>, entity: string, items: { id: string }[]): T[] {
  const valid: T[] = [];
  for (const item of items) {
    const result = schema.safeParse(item);
    if (result.success) valid.push(result.data);
    else {
      console.warn(`Skipping invalid ${entity} row`, {
        id: item.id,
        issues: loggableIssues(result.error),
      });
    }
  }
  return valid;
}
