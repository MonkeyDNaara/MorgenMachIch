import type { Workout } from "@/lib/types/training";
import { normalizeTrainingName } from "@/lib/domain/trainingNames";
import { formatWeight } from "@/features/training/lib/numberInput";
import { workoutTitle } from "@/features/training/lib/trainingSummary";

/**
 * Pure numbers behind the dashboard's Training card (#434). Like on /stats/training only sets
 * with reps entered count, so a skipped round or exercise changes nothing.
 */

/** What the chart shows: every session, those of one training, or one exercise. */
export type ProgressView =
  { kind: "all" } | { kind: "training"; key: string } | { kind: "exercise"; id: string };

export type ProgressPoint = {
  session: Workout;
  reps: number;
  /** `null` when the exercise has no weight entered; a session's total is 0 then. */
  weightKg: number | null;
};

export type TrainingOption = { key: string; name: string };

const trainingKey = (session: Workout) => normalizeTrainingName(workoutTitle(session));

/**
 * The trainings that have sessions, the most recent one first. A session is a copy that knows
 * its training only by name, so sessions from before a rename stay under the old name.
 */
export function trainingOptions(finished: Workout[]): TrainingOption[] {
  const options = new Map<string, TrainingOption>();
  for (const session of [...finished].reverse()) {
    const key = trainingKey(session);
    if (!options.has(key)) options.set(key, { key, name: workoutTitle(session) });
  }
  return [...options.values()];
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const average = (values: number[]) => (values.length === 0 ? null : sum(values) / values.length);

/**
 * One point per session, in the order of `sessions`. Sessions show their totals (weight = reps ×
 * kg, added up); an exercise shows its average per round, the weight only over the rounds that
 * have one (#600). Sessions without reps are no point.
 */
export function progressPoints(sessions: Workout[], view: ProgressView): ProgressPoint[] {
  return sessions.flatMap((session) => {
    if (view.kind === "training" && trainingKey(session) !== view.key) return [];
    const done = session.sets.flatMap(({ exerciseId, reps, weightKg }) =>
      reps === null || (view.kind === "exercise" && exerciseId !== view.id)
        ? []
        : [{ reps, weightKg }],
    );
    if (done.length === 0) return [];
    const reps = done.map((set) => set.reps);
    if (view.kind === "exercise") {
      const weights = done.map((set) => set.weightKg).filter((kg) => kg !== null);
      return [{ session, reps: average(reps) ?? 0, weightKg: average(weights) }];
    }
    const lifted = done.map((set) => set.reps * (set.weightKg ?? 0));
    return [{ session, reps: sum(reps), weightKg: sum(lifted) }];
  });
}

/** Totals as whole numbers ("1240"), averages with one decimal ("14,5"). */
export function formatAmount(value: number, view: ProgressView): string {
  return formatWeight(view.kind === "exercise" ? Math.round(value * 10) / 10 : Math.round(value));
}

/** "+4 kg", "−2" or "No change", from the first to the newest value as they are shown. */
export function changeText(values: number[], view: ProgressView, unit = ""): string {
  const shown = (value: number) => Number(formatAmount(value, view).replace(",", "."));
  const change = shown(values[values.length - 1]) - shown(values[0]);
  const amount = formatAmount(Math.abs(change), view);
  if (amount === "0") return "No change";
  return `${change > 0 ? "+" : "−"}${amount}${unit}`;
}
