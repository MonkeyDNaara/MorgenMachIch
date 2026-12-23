import type { Training, Workout, WorkoutFormat } from "@/lib/types/training";

/** Pure display helpers for the training pages (#510, #572). */

/** Today as a local `YYYY-MM-DD` — the `date` of a new draft. */
export function localDay(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** `2026-12-08` → "Tue 08 Dec" (the day as stored, no time zone shift). */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const local = new Date(year, month - 1, date);
  const weekday = local.toLocaleDateString("en-GB", { weekday: "short" });
  const rest = local.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return `${weekday} ${rest}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const FORMAT_NAME: Record<WorkoutFormat, string> = {
  sets: "Sets",
  circuit: "Circuit",
  emom: "EMOM",
  flow: "Flow",
};

/** The title, or the format's name for an untitled workout. */
export function workoutTitle(workout: Workout): string {
  return workout.title ?? FORMAT_NAME[workout.format];
}

/** A training's card: "6 exercises · 3 rounds · 40 s work / 20 s rest". */
export function trainingSummary(training: Training): string {
  const { exercises, rounds, workS } = training;
  // EMOM has no rest: the timer goes straight to the next exercise.
  const restS = training.format === "emom" ? null : training.restS;
  const parts = [plural(exercises.length, "exercise")];
  if (rounds !== null) parts.push(plural(rounds, "round"));
  if (workS === null) parts.push(FORMAT_NAME[training.format]);
  else parts.push(restS === null ? `${workS} s work` : `${workS} s work / ${restS} s rest`);
  return parts.join(" · ");
}

export type SessionExercise = {
  exerciseId: string;
  /** The reps of each round, `null` where none were entered. */
  reps: (number | null)[];
  /** The heaviest weight of the session. */
  weightKg: number | null;
};

/** What a finished session shows per exercise, in the order it was done. */
export function sessionExercises(workout: Workout): SessionExercise[] {
  const positions = [...new Set(workout.sets.map((set) => set.position))].sort((a, b) => a - b);
  return positions.map((position) => {
    const sets = workout.sets
      .filter((set) => set.position === position)
      .sort((a, b) => a.round - b.round);
    const weights = sets.flatMap((set) => (set.weightKg === null ? [] : [set.weightKg]));
    return {
      exerciseId: sets[0].exerciseId,
      reps: sets.map((set) => set.reps),
      weightKg: weights.length ? Math.max(...weights) : null,
    };
  });
}
