import type { DataCounts } from "@/lib/api/data";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "a, b and c" */
export const joinWords = (words: string[]): string =>
  `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/** True for the owner: only then does the server send the training counts (#597). */
export const hasTrainingCounts = (counts: DataCounts): boolean => counts.trainings !== undefined;

export const describeEntries = (n: number): string =>
  plural(n, "dashboard entry", "dashboard entries");

/** All dashboard entries (#426); named only when there are any, most accounts have none. */
export const allEntries = (counts: DataCounts): number =>
  counts.dashboardEntries + counts.dashboardItems;

/** "2 tasks, 1 recurring series and 1 label", for the owner with the training data. */
export function describeCounts(counts: DataCounts): string {
  const parts = [
    plural(counts.tasks, "task", "tasks"),
    plural(counts.taskSeries, "recurring series", "recurring series"),
    plural(counts.labels, "label", "labels"),
  ];
  const entries = allEntries(counts);
  if (entries > 0) parts.push(describeEntries(entries));
  if (hasTrainingCounts(counts)) {
    parts.push(
      plural(counts.trainings ?? 0, "training", "trainings"),
      plural(counts.workouts ?? 0, "session", "sessions"),
      plural(counts.exercises ?? 0, "exercise", "exercises"),
    );
  }
  return joinWords(parts);
}

/** Nothing that "Delete all data" would remove. */
export const nothingToDelete = (counts: DataCounts): boolean =>
  Object.values(counts).every((n) => !n);
