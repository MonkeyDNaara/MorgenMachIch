import { REPS_MAX } from "@/lib/types/training";

/**
 * Parses what is typed into a number field (#433). Empty → `null`; counts are whole numbers
 * up to `max` (#532: the schema's bounds, so autosave never sends a value the server refuses);
 * weights accept a comma ("14,5") and at most two decimals up to 999.99.
 * Anything else is `undefined` (= not a valid value yet, keep the old one).
 */
export function parseCountUpTo(max: number) {
  return (text: string): number | null | undefined => {
    const trimmed = text.trim();
    if (trimmed === "") return null;
    if (!/^\d{1,6}$/.test(trimmed)) return undefined;
    const n = Number(trimmed);
    return n <= max ? n : undefined;
  };
}

/** Reps: whole numbers up to `REPS_MAX`. */
export const parseReps = parseCountUpTo(REPS_MAX);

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
