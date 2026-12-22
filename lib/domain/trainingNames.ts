/**
 * The key two training names (and a session's title) are compared by (#570): trimmed, case
 * ignored. Stricter than exercise names on purpose: "Leg day" and "Legday" stay two trainings.
 */
export function normalizeTrainingName(name: string): string {
  return name.trim().toLowerCase();
}
