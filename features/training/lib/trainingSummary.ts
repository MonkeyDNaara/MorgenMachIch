import type { Workout } from "@/lib/types/training";

/** Pure display helpers for the training page (#510). */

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

/** The latest completed workout (the list is newest day first), or undefined. */
export function lastCompleted(workouts: Workout[]): Workout | undefined {
  return workouts.find((workout) => workout.status === "completed");
}

export function exerciseCount(workout: Workout): number {
  return new Set(workout.sets.map((set) => set.exerciseId)).size;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const FORMAT_NAME: Record<Workout["format"], string> = {
  sets: "Sets",
  circuit: "Circuit",
  emom: "EMOM",
  flow: "Flow",
};

/** The title, or the format's name for an untitled workout. */
export function workoutTitle(workout: Workout): string {
  return workout.title ?? FORMAT_NAME[workout.format];
}

/** Start card: "Tue 08 Dec · 6 exercises · 3 rounds · 40 s work / 20 s rest". */
export function repeatSummary(workout: Workout): string {
  const parts = [formatDay(workout.date), plural(exerciseCount(workout), "exercise")];
  if (workout.rounds !== null) parts.push(plural(workout.rounds, "round"));
  if (workout.workS !== null) {
    parts.push(
      workout.restS === null
        ? `${workout.workS} s work`
        : `${workout.workS} s work / ${workout.restS} s rest`,
    );
  }
  return parts.join(" · ");
}

/** Recent list: "Tue 08 Dec · 29 min · 18 sets", a draft "Draft · started Mon 30 Nov". */
export function recentSummary(workout: Workout): string {
  if (workout.status === "draft") return `Draft · started ${formatDay(workout.date)}`;
  const parts = [formatDay(workout.date)];
  if (workout.durationMin !== null) parts.push(`${workout.durationMin} min`);
  parts.push(plural(workout.sets.length, "set"));
  return parts.join(" · ");
}
