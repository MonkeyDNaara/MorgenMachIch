"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import DeleteTrainingDialog from "@/features/training/components/DeleteTrainingDialog";
import ExercisePicker from "@/features/training/components/ExercisePicker";
import NumberField from "@/features/training/components/NumberField";
import TrainingExerciseList from "@/features/training/components/TrainingExerciseList";
import { exerciseNames } from "@/features/training/hooks/useTrainings";
import { parseCountUpTo } from "@/features/training/lib/numberInput";
import {
  ensureExercise,
  saveTraining,
  TrainingRequestError,
} from "@/features/training/lib/trainingApi";
import {
  draftOf,
  draftProblem,
  newDraft,
  toTraining,
  withExercise,
  withMoved,
  type TrainingDraft,
} from "@/features/training/lib/trainingDraft";
import { FORMAT_NAME } from "@/features/training/lib/trainingSummary";
import {
  REST_S_MAX,
  ROUNDS_MAX,
  WORK_S_MAX,
  WORKOUT_TITLE_MAX,
  WorkoutFormatSchema,
  type Exercise,
  type Training,
  type WorkoutFormat,
} from "@/lib/types/training";

/** Rounds and work are at least 1 when given; rest may be 0. */
const fromOne = (max: number) => (text: string) => {
  const n = parseCountUpTo(max)(text);
  return n === 0 ? undefined : n;
};
const parseRounds = fromOne(ROUNDS_MAX);
const parseWorkS = fromOne(WORK_S_MAX);
const parseRestS = parseCountUpTo(REST_S_MAX);

type TrainingEditorProps = {
  /** Undefined for a new training. */
  training: Training | undefined;
  exercises: Exercise[];
  fetchImpl?: typeof fetch;
};

type Problem = { field: "name" | "exercises" | null; message: string };

/**
 * The form of a training (#572): name, format, timer settings and the exercises with reps,
 * weight and order. Nothing is saved before "Save"; when saving fails, everything typed stays.
 * Changes count for future sessions only (decision 4 of the own-trainings plan).
 */
export default function TrainingEditor({ training, exercises, fetchImpl }: TrainingEditorProps) {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<TrainingDraft>(() =>
    training ? draftOf(training) : newDraft(),
  );
  // Exercises created here ("Create “…”") are not in the loaded list yet.
  const [known, setKnown] = useState(exercises);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const nameOf = exerciseNames(known);
  const change = (patch: Partial<TrainingDraft>) => setDraft((old) => ({ ...old, ...patch }));

  function refuse(next: Problem) {
    setProblem(next);
    if (next.field === "name") nameRef.current?.focus();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const missing = draftProblem(draft);
    if (missing) return refuse(missing);
    setSaving(true);
    setProblem(null);
    try {
      await saveTraining(training?.id ?? null, toTraining(draft), fetchImpl);
      router.push("/training");
    } catch (error) {
      setSaving(false);
      const known = error instanceof TrainingRequestError ? error.error : null;
      refuse(
        known?.issue?.path === "name"
          ? { field: "name", message: `${known.issue.message}.` }
          : {
              field: null,
              message: `The training could not be saved, your entries are still here. ${
                known?.message ?? "Try again."
              }`,
            },
      );
    }
  }

  return (
    <form noValidate onSubmit={(event) => void save(event)} className="flex flex-col gap-5">
      <label className="flex flex-col gap-1 text-sm">
        Name
        <input
          ref={nameRef}
          type="text"
          value={draft.name}
          maxLength={WORKOUT_TITLE_MAX}
          autoComplete="off"
          placeholder="e.g. Full body"
          aria-invalid={problem?.field === "name" || undefined}
          aria-describedby={problem?.field === "name" ? "training-problem" : undefined}
          onChange={(event) => change({ name: event.target.value })}
          className={`input min-h-11 w-full text-base ${
            problem?.field === "name" ? "input-error" : ""
          }`}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Format
        <select
          value={draft.format}
          onChange={(event) => change({ format: event.target.value as WorkoutFormat })}
          className="select min-h-11 w-full text-base"
        >
          {WorkoutFormatSchema.options.map((format) => (
            <option key={format} value={format}>
              {FORMAT_NAME[format]}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-sm">
          Rounds
          <NumberField
            label="Rounds"
            value={draft.rounds}
            inputMode="numeric"
            parse={parseRounds}
            placeholder="–"
            onCommit={(rounds) => change({ rounds })}
            className="w-full"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Work (s)
          <NumberField
            label="Work seconds"
            value={draft.workS}
            inputMode="numeric"
            parse={parseWorkS}
            placeholder="–"
            onCommit={(workS) => change({ workS })}
            className="w-full"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Rest (s)
          <NumberField
            label="Rest seconds"
            value={draft.restS}
            inputMode="numeric"
            parse={parseRestS}
            placeholder="–"
            onCommit={(restS) => change({ restS })}
            className="w-full"
          />
        </label>
      </div>

      <section aria-labelledby="training-exercises" className="flex flex-col gap-3">
        <h2 id="training-exercises" className="font-medium">
          Exercises
        </h2>
        {draft.exercises.length === 0 ? (
          <p className="surface-panel p-4 text-sm text-muted">
            No exercises yet. Add the first one below.
          </p>
        ) : (
          <TrainingExerciseList
            exercises={draft.exercises}
            nameOf={nameOf}
            onMove={(from, to) => setDraft((old) => withMoved(old, from, to))}
            onChange={(key, patch) =>
              setDraft((old) => ({
                ...old,
                exercises: old.exercises.map((e) => (e.key === key ? { ...e, ...patch } : e)),
              }))
            }
            onRemove={(key) =>
              setDraft((old) => ({
                ...old,
                exercises: old.exercises.filter((e) => e.key !== key),
              }))
            }
          />
        )}
        <ExercisePicker
          exercises={known}
          taken={draft.exercises.map((e) => e.exerciseId)}
          onPick={(exercise) => setDraft((old) => withExercise(old, exercise.id))}
          onCreate={async (name) => {
            const exercise = await ensureExercise(name, fetchImpl);
            setKnown((old) => (old.some((e) => e.id === exercise.id) ? old : [...old, exercise]));
            return exercise;
          }}
        />
      </section>

      {problem && (
        <p
          id="training-problem"
          role="alert"
          className="rounded-box border border-error/60 bg-base-200 p-3 text-sm text-error"
        >
          {problem.message}
        </p>
      )}
      <div className="flex gap-2">
        <Link href="/training" className="btn btn-outline min-h-11">
          Cancel
        </Link>
        <button type="submit" className="btn btn-primary min-h-11 flex-1" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {training && (
        <>
          <button
            type="button"
            className="btn btn-ghost min-h-11 gap-2 text-error"
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={18} strokeWidth={1.8} aria-hidden />
            Delete training
          </button>
          <DeleteTrainingDialog
            open={deleting}
            training={training}
            onDeleted={() => router.push("/training")}
            onClose={() => setDeleting(false)}
            fetchImpl={fetchImpl}
          />
        </>
      )}
    </form>
  );
}
