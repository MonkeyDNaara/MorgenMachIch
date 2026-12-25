import type { DataCounts } from "@/lib/api/data";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** True for the owner: only then does the server send the training counts (#597). */
export const hasTrainingCounts = (counts: DataCounts): boolean => counts.trainings !== undefined;

/** "2 tasks, 1 recurring series and 1 label", for the owner with the training data. */
export function describeCounts(counts: DataCounts): string {
  const parts = [
    plural(counts.tasks, "task", "tasks"),
    plural(counts.taskSeries, "recurring series", "recurring series"),
    plural(counts.labels, "label", "labels"),
  ];
  if (hasTrainingCounts(counts)) {
    parts.push(
      plural(counts.trainings ?? 0, "training", "trainings"),
      plural(counts.workouts ?? 0, "session", "sessions"),
      plural(counts.exercises ?? 0, "exercise", "exercises"),
    );
  }
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Nothing that "Delete all data" would remove. */
export const nothingToDelete = (counts: DataCounts): boolean =>
  Object.values(counts).every((n) => !n);
