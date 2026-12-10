/**
 * Parses what is typed into a reps or weight field (#433). Empty → `null`; reps are whole
 * numbers up to 9999; weights accept a comma ("14,5") and at most two decimals up to 999.99.
 * Anything else is `undefined` (= not a valid value yet, keep the old one).
 */
export function parseReps(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  return /^\d{1,4}$/.test(trimmed) ? Number(trimmed) : undefined;
}

export function parseWeight(text: string): number | null | undefined {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return null;
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

/** A weight as typed in Germany and shown in the mockup: "14", "8,5". */
export function formatWeight(kg: number): string {
  return String(kg).replace(".", ",");
}
