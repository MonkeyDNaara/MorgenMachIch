import { normalizeLabelName } from "@/lib/domain/labelNames";

/**
 * The key two exercise names are compared by (#432): the same rule as labels, so
 * "Push-ups", "push ups" and " PUSHUPS " are one exercise.
 */
export function normalizeExerciseName(name: string): string {
  return normalizeLabelName(name.trim());
}
