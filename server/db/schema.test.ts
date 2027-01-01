import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { AppSettingsSchema, LabelSchema, TaskSchema, TaskSeriesSchema } from "@/lib/types";
import { DashboardEntrySchema } from "@/lib/types/dashboard";
import {
  ExerciseSchema,
  TrainingExerciseSchema,
  TrainingSchema,
  WorkoutSchema,
  WorkoutSetSchema,
} from "@/lib/types/training";
import {
  appSettings,
  dashboardEntries,
  exercises,
  labels,
  seriesLabels,
  subtasks,
  taskLabels,
  taskSeries,
  tasks,
  trainingExercises,
  trainings,
  workoutSets,
  workouts,
} from "@/server/db/schema";

/**
 * #307 acceptance: every field of the API schemas in `lib/types` has a home in the
 * database. A new Zod field without a column (or an entry here) fails this test.
 */
function columnsOf(table: Parameters<typeof getTableColumns>[0]) {
  return Object.keys(getTableColumns(table));
}

describe("schema covers the API types", () => {
  it("Task: own columns, labels in task_labels, subtasks in subtasks", () => {
    const elsewhere = { labelIds: taskLabels, subtasks };
    for (const field of Object.keys(TaskSchema.shape)) {
      if (field in elsewhere) continue;
      expect(columnsOf(tasks), `tasks.${field}`).toContain(field);
    }
    expect(columnsOf(taskLabels)).toEqual(["taskId", "labelId"]);
    expect(columnsOf(subtasks)).toEqual(
      expect.arrayContaining(["id", "title", "done", "sortOrder"]),
    );
  });

  it("TaskSeries: own columns, labels in series_labels", () => {
    for (const field of Object.keys(TaskSeriesSchema.shape)) {
      if (field === "labelIds") continue;
      expect(columnsOf(taskSeries), `task_series.${field}`).toContain(field);
    }
    expect(columnsOf(seriesLabels)).toEqual(["seriesId", "labelId"]);
  });

  it("DashboardEntry (#426)", () => {
    for (const field of Object.keys(DashboardEntrySchema.shape)) {
      expect(columnsOf(dashboardEntries), `dashboard_entries.${field}`).toContain(field);
    }
  });

  it("Label", () => {
    for (const field of Object.keys(LabelSchema.shape)) {
      expect(columnsOf(labels), `labels.${field}`).toContain(field);
    }
  });

  it("AppSettings: one row per user instead of the fixed id", () => {
    for (const field of Object.keys(AppSettingsSchema.shape)) {
      if (field === "id") continue; // "app" becomes user_id
      expect(columnsOf(appSettings), `app_settings.${field}`).toContain(field);
    }
    expect(columnsOf(appSettings)).toEqual(expect.arrayContaining(["userId", "timeZone"]));
  });

  it("Training: exercises, workouts and their sets (#432)", () => {
    for (const field of Object.keys(ExerciseSchema.shape)) {
      expect(columnsOf(exercises), `exercises.${field}`).toContain(field);
    }
    for (const field of Object.keys(WorkoutSchema.shape)) {
      if (field === "sets") continue; // own table
      expect(columnsOf(workouts), `workouts.${field}`).toContain(field);
    }
    for (const field of Object.keys(WorkoutSetSchema.shape)) {
      expect(columnsOf(workoutSets), `workout_sets.${field}`).toContain(field);
    }
  });

  it("Own trainings and their exercises (#570)", () => {
    for (const field of Object.keys(TrainingSchema.shape)) {
      if (field === "exercises" || field === "openWorkoutId") continue; // own table / derived
      expect(columnsOf(trainings), `trainings.${field}`).toContain(field);
    }
    for (const field of Object.keys(TrainingExerciseSchema.shape)) {
      expect(columnsOf(trainingExercises), `training_exercises.${field}`).toContain(field);
    }
    expect(columnsOf(workouts)).toContain("trainingId");
  });

  it("every owned table carries user_id and the lifecycle columns", () => {
    for (const table of [labels, taskSeries, tasks, exercises, trainings, workouts]) {
      expect(columnsOf(table)).toEqual(
        expect.arrayContaining(["userId", "createdAt", "updatedAt", "deletedAt", "source"]),
      );
    }
    expect(columnsOf(subtasks)).toContain("userId");
  });
});
