import {
  TRAINING_EXERCISES_MAX,
  WORKOUT_SETS_MAX,
  type NewTraining,
  type Training,
  type TrainingExercise,
} from "@/lib/types/training";

/** The editor's state (#572): a training that is not saved yet. Pure, no React. */

/** `key` identifies the row while dragging; the same exercise may appear twice. */
export type DraftExercise = TrainingExercise & { key: string };
export type TrainingDraft = Omit<NewTraining, "exercises" | "isWarmup"> & {
  isWarmup: boolean;
  exercises: DraftExercise[];
};

const withKey = (exercise: TrainingExercise): DraftExercise => ({
  exerciseId: exercise.exerciseId,
  reps: exercise.reps,
  weightKg: exercise.weightKg,
  key: crypto.randomUUID(),
});

/** A new training starts with the usual circuit: 40 s work, 20 s rest, 3 rounds. */
export function newDraft(): TrainingDraft {
  return {
    name: "",
    format: "circuit",
    workS: 40,
    restS: 20,
    rounds: 3,
    isWarmup: false,
    exercises: [],
  };
}

export function draftOf(training: Training): TrainingDraft {
  const { name, format, workS, restS, rounds, isWarmup, exercises } = training;
  return { name, format, workS, restS, rounds, isWarmup, exercises: exercises.map(withKey) };
}

export function withExercise(draft: TrainingDraft, exerciseId: string): TrainingDraft {
  const added = withKey({ exerciseId, reps: null, weightKg: null });
  return { ...draft, exercises: [...draft.exercises, added] };
}

/** Moves the row at `from` to `to`; out of range changes nothing. */
export function withMoved(draft: TrainingDraft, from: number, to: number): TrainingDraft {
  const { length } = draft.exercises;
  if (from === to || Math.min(from, to) < 0 || Math.max(from, to) >= length) return draft;
  const exercises = [...draft.exercises];
  exercises.splice(to, 0, ...exercises.splice(from, 1));
  return { ...draft, exercises };
}

/** What is still missing, in words; `null` when the draft can be saved. */
export function draftProblem(
  draft: TrainingDraft,
): { field: "name" | "exercises"; message: string } | null {
  if (!draft.name.trim()) return { field: "name", message: "Enter a name." };
  const count = draft.exercises.length;
  if (count === 0) return { field: "exercises", message: "Add at least one exercise." };
  if (count > TRAINING_EXERCISES_MAX || count * (draft.rounds ?? 1) > WORKOUT_SETS_MAX) {
    return {
      field: "exercises",
      message: `Too many sets: at most ${TRAINING_EXERCISES_MAX} exercises and ${WORKOUT_SETS_MAX} sets.`,
    };
  }
  return null;
}

/** The request body: without the row keys, and without a rest that EMOM doesn't use (#573). */
export function toTraining(draft: TrainingDraft): NewTraining {
  return {
    ...draft,
    name: draft.name.trim(),
    restS: draft.format === "emom" ? null : draft.restS,
    exercises: draft.exercises.map(({ exerciseId, reps, weightKg }) => ({
      exerciseId,
      reps,
      weightKg,
    })),
  };
}
