import {
  DURATION_MIN_MAX,
  ROUNDS_MAX,
  WORKOUT_SETS_MAX,
  type Workout,
  type WorkoutSet,
} from "@/lib/types/training";

/**
 * The session view's model (#433), pure: a workout is a lineup of exercises (one per
 * `position`) repeated for every round. Every edit returns a new workout, and every round
 * keeps a set for every exercise (reps `null` until entered), so the lineup survives a reload.
 */

/** The fields the session edits; `PATCH` sends them all (sets replace all sets). */
export type SessionPatch = Pick<
  Workout,
  "title" | "format" | "workS" | "restS" | "rounds" | "durationMin" | "notes" | "sets"
>;

export function toPatch(workout: Workout): SessionPatch {
  const { title, format, workS, restS, rounds, durationMin, notes, sets } = workout;
  return { title, format, workS, restS, rounds, durationMin, notes, sets };
}

const bySlot = (a: WorkoutSet, b: WorkoutSet) => a.round - b.round || a.position - b.position;

const emptySet = (exerciseId: string, round: number, position: number): WorkoutSet => ({
  exerciseId,
  round,
  position,
  reps: null,
  weightKg: null,
  durationS: null,
  distanceM: null,
});

/** The exercise ids in lineup order (taken from the earliest round that has the position). */
export function lineupOf(workout: Workout): string[] {
  const lineup: string[] = [];
  for (const set of [...workout.sets].sort(bySlot)) {
    lineup[set.position] ??= set.exerciseId;
  }
  return lineup.filter((id): id is string => id !== undefined);
}

/** How many rounds the session shows: the setting, or more when sets already exist beyond it. */
export function roundCount(workout: Workout): number {
  const highest = workout.sets.reduce((max, set) => Math.max(max, set.round), 0);
  return Math.max(workout.rounds ?? 1, highest, 1);
}

export function setAt(workout: Workout, round: number, position: number): WorkoutSet | undefined {
  return workout.sets.find((set) => set.round === round && set.position === position);
}

/** Every round gets a set for every lineup position (missing ones empty), sorted. */
function normalized(workout: Workout, lineup: string[], rounds: number): Workout {
  const sets: WorkoutSet[] = [];
  for (let round = 1; round <= rounds; round++) {
    lineup.forEach((exerciseId, position) => {
      const existing = setAt(workout, round, position);
      sets.push(
        existing && existing.exerciseId === exerciseId
          ? existing
          : {
              ...emptySet(exerciseId, round, position),
              weightKg: weightBefore(workout, round, position),
            },
      );
    });
  }
  return { ...workout, rounds, sets };
}

/** The weight of the same position in the latest earlier round — a new round starts with it. */
function weightBefore(workout: Workout, round: number, position: number): number | null {
  for (let r = round - 1; r >= 1; r--) {
    const set = setAt(workout, r, position);
    if (set) return set.weightKg;
  }
  return null;
}

function updateSet(
  workout: Workout,
  round: number,
  position: number,
  change: Partial<Pick<WorkoutSet, "reps" | "weightKg">>,
): Workout {
  return {
    ...workout,
    sets: workout.sets.map((set) =>
      set.round === round && set.position === position ? { ...set, ...change } : set,
    ),
  };
}

export function withReps(workout: Workout, round: number, position: number, reps: number | null) {
  return updateSet(workout, round, position, { reps });
}

/**
 * Weight of one exercise from `round` on: later rounds that still had the old weight follow,
 * so changing the dumbbell once is enough; earlier rounds keep what was lifted.
 */
export function withWeight(
  workout: Workout,
  round: number,
  position: number,
  weightKg: number | null,
): Workout {
  const old = setAt(workout, round, position)?.weightKg ?? null;
  return {
    ...workout,
    sets: workout.sets.map((set) => {
      if (set.position !== position || set.round < round) return set;
      if (set.round === round || set.weightKg === old) return { ...set, weightKg };
      return set;
    }),
  };
}

/** Whether another exercise fits: more sets than the server takes could not be saved (#573). */
export function canAddExercise(workout: Workout): boolean {
  return (lineupOf(workout).length + 1) * roundCount(workout) <= WORKOUT_SETS_MAX;
}

export function addExercise(workout: Workout, exerciseId: string): Workout {
  const lineup = lineupOf(workout);
  if (lineup.includes(exerciseId) || !canAddExercise(workout)) return workout;
  return normalized(workout, [...lineup, exerciseId], roundCount(workout));
}

export function removeExercise(workout: Workout, position: number): Workout {
  const remaining = workout.sets
    .filter((set) => set.position !== position)
    .map((set) => (set.position > position ? { ...set, position: set.position - 1 } : set));
  return { ...workout, sets: remaining.sort(bySlot) };
}

/** Moves the exercise at `position` one place up (-1) or down (+1) in every round. */
export function moveExercise(workout: Workout, position: number, direction: -1 | 1): Workout {
  const target = position + direction;
  if (target < 0 || target >= lineupOf(workout).length) return workout;
  const sets = workout.sets.map((set) => {
    if (set.position === position) return { ...set, position: target };
    if (set.position === target) return { ...set, position };
    return set;
  });
  return { ...workout, sets: sets.sort(bySlot) };
}

/** Most rounds a session can have with its exercises: what the server accepts (#573). */
export function maxRounds(workout: Workout): number {
  return Math.min(ROUNDS_MAX, Math.floor(WORKOUT_SETS_MAX / Math.max(1, lineupOf(workout).length)));
}

/** Sets the number of rounds; new rounds start empty with the last weights, removed ones go. */
export function withRounds(workout: Workout, rounds: number): Workout {
  const count = Math.max(1, Math.min(rounds, maxRounds(workout)));
  const kept = { ...workout, sets: workout.sets.filter((set) => set.round <= count) };
  return normalized(kept, lineupOf(workout), count);
}

/** Totals for the finish sheet: sets with reps entered and the sum of their reps. */
export function totals(workout: Workout): { sets: number; reps: number } {
  const done = workout.sets.filter((set) => set.reps !== null);
  return { sets: done.length, reps: done.reduce((sum, set) => sum + (set.reps ?? 0), 0) };
}

/** Minutes since the draft was started, at least 1 — the duration shown when finishing. */
export function minutesSince(startIso: string, now: Date = new Date()): number {
  return Math.max(1, Math.round((now.getTime() - new Date(startIso).getTime()) / 60_000));
}

/**
 * The duration saved when a training is finished (#532): minutes since the start, at most
 * `DURATION_MIN_MAX`. A draft made days earlier and finished without the timer would otherwise
 * count every minute since then — and the server refuses more than the maximum.
 */
export function sessionMinutes(startIso: string, now: Date = new Date()): number {
  return Math.min(DURATION_MIN_MAX, minutesSince(startIso, now));
}

/**
 * "Last time" per exercise: reps per round and the top weight from the most recent completed
 * workout (other than `currentId`) that had the exercise and is no warm-up (#616).
 * `completed` is newest first.
 */
export type LastValue = { reps: Map<number, number | null>; weightKg: number | null };
export type LastValues = Map<string, LastValue>;

export function lastValues(completed: Workout[], currentId: string): LastValues {
  const result: LastValues = new Map();
  for (const workout of completed) {
    if (workout.id === currentId || workout.status !== "completed" || workout.isWarmup) continue;
    const fromThis = new Map<string, LastValue>();
    for (const set of workout.sets) {
      if (result.has(set.exerciseId)) continue; // a newer workout already had it
      const entry = fromThis.get(set.exerciseId) ?? { reps: new Map(), weightKg: null };
      entry.reps.set(set.round, set.reps);
      if (set.weightKg !== null && (entry.weightKg === null || set.weightKg > entry.weightKg)) {
        entry.weightKg = set.weightKg;
      }
      fromThis.set(set.exerciseId, entry);
    }
    for (const [id, entry] of fromThis) result.set(id, entry);
  }
  return result;
}
