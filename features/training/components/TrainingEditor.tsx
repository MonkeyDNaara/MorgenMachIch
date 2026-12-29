"use client";

import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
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

/** Where the message is shown: next to what it is about, or at the Save button. */
type Place = "name" | "timer" | "exercises" | "save";
type Problem = { place: Place; message: string };

/**
 * The form of a training (#572): name, format, timer settings and the exercises with reps,
 * weight and order. Nothing is saved before "Save"; when saving fails, everything typed stays.
 * Changes count for future sessions only (decision 4 of the own-trainings plan), except for the
 * warm-up mark, which also applies to past sessions (#615).
 */
export default function TrainingEditor({ training, exercises, fetchImpl }: TrainingEditorProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<TrainingDraft>(() =>
    training ? draftOf(training) : newDraft(),
  );
  // Exercises created here ("Create “…”") are not in the loaded list yet.
  const [known, setKnown] = useState(exercises);
  // Deleted elsewhere since the list was loaded: not offered again.
  const [gone, setGone] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const nameOf = exerciseNames(known);
  const change = (patch: Partial<TrainingDraft>) => setDraft((old) => ({ ...old, ...patch }));

  const pickerInput = () => formRef.current?.querySelector<HTMLInputElement>("[role=combobox]");

  /** What was typed but is not in the draft: an invalid number, an exercise not added yet. */
  function unfinished(): (Problem & { input: HTMLInputElement }) | null {
    const number = formRef.current?.querySelector<HTMLInputElement>(
      "[data-limits][aria-invalid=true]",
    );
    if (number) {
      const label = number.getAttribute("aria-label");
      return {
        place: number.closest("section") ? "exercises" : "timer",
        message: `${label}: enter a number from ${number.dataset.limits}, or leave it empty.`,
        input: number,
      };
    }
    const picker = pickerInput();
    if (!picker?.value.trim()) return null;
    const message = `“${picker.value.trim()}” is not added yet. Choose it in the list, or clear the field.`;
    return { place: "exercises", message, input: picker };
  }

  function remove(key: string) {
    const index = draft.exercises.findIndex((exercise) => exercise.key === key);
    // The focus moves on before its row disappears: to the next row, the one before, the picker.
    const buttons = formRef.current?.querySelectorAll<HTMLElement>("[data-remove]");
    (buttons?.[index + 1] ?? buttons?.[index - 1] ?? pickerInput())?.focus();
    setProblem(null);
    setAnnouncement(`${nameOf(draft.exercises[index].exerciseId)} removed`);
    setDraft((old) => ({ ...old, exercises: old.exercises.filter((e) => e.key !== key) }));
  }

  /** The server's reason, at the field it is about where there is one. */
  function serverProblem(error: unknown): Problem {
    const refused = error instanceof TrainingRequestError ? error.error : null;
    const issue = refused?.issue;
    if (issue?.path === "name") return { place: "name", message: `${issue.message}.` };
    const deleted =
      issue?.path === "exercises" &&
      draft.exercises.find(({ exerciseId }) => issue.message.includes(exerciseId));
    if (deleted) {
      setGone((old) => [...old, deleted.exerciseId]);
      const name = nameOf(deleted.exerciseId);
      return {
        place: "exercises",
        message: `“${name}” was deleted elsewhere. Remove it, then add it again if you need it.`,
      };
    }
    const reason = refused?.message ?? "Try again.";
    return {
      place: "save",
      message: `The training could not be saved, your entries are still here. ${reason}`,
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const typed = unfinished();
    if (typed) {
      setProblem(typed);
      typed.input.focus();
      return;
    }
    const missing = draftProblem(draft);
    if (missing) {
      setProblem({ place: missing.field, message: missing.message });
      if (missing.field === "name") nameRef.current?.focus();
      return;
    }
    const focused = document.activeElement;
    setSaving(true);
    setProblem(null);
    try {
      await saveTraining(training?.id ?? null, toTraining(draft), fetchImpl);
      router.push("/training");
    } catch (error) {
      const next = serverProblem(error);
      // The fields are locked while saving; they can only take the focus once that is rendered.
      flushSync(() => {
        setSaving(false);
        setProblem(next);
      });
      if (next.place === "name") nameRef.current?.focus();
      else if (focused instanceof HTMLElement) focused.focus();
    }
  }

  const problemAt = (place: Place) =>
    problem?.place === place && (
      <p
        id="training-problem"
        role="alert"
        className="rounded-box border border-error/60 bg-base-200 p-3 text-sm text-error"
      >
        {problem.message}
      </p>
    );

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void save(event)}
      className="flex flex-col gap-5"
    >
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            Name
            <input
              ref={nameRef}
              type="text"
              value={draft.name}
              maxLength={WORKOUT_TITLE_MAX}
              autoComplete="off"
              placeholder="e.g. Full body"
              aria-invalid={problem?.place === "name" || undefined}
              aria-describedby={problem?.place === "name" ? "training-problem" : undefined}
              onChange={(event) => change({ name: event.target.value })}
              className={`input min-h-11 w-full text-base ${
                problem?.place === "name" ? "input-error" : ""
              }`}
            />
          </label>
          {problemAt("name")}
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Format
          <select
            value={draft.format}
            onChange={(event) => {
              // The message may be about the rest field, which EMOM doesn't have.
              if (problem?.place === "timer") setProblem(null);
              change({ format: event.target.value as WorkoutFormat });
            }}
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
              limits={`1 to ${ROUNDS_MAX}`}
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
              limits={`1 to ${WORK_S_MAX}`}
              placeholder="–"
              onCommit={(workS) => change({ workS })}
              className="w-full"
            />
          </label>
          {/* EMOM has no rest: the next interval starts at once (#573). */}
          {draft.format !== "emom" && (
            <label className="flex flex-col gap-1 text-sm">
              Rest (s)
              <NumberField
                label="Rest seconds"
                value={draft.restS}
                inputMode="numeric"
                parse={parseRestS}
                limits={`0 to ${REST_S_MAX}`}
                placeholder="–"
                onCommit={(restS) => change({ restS })}
                className="w-full"
              />
            </label>
          )}
        </div>
        {problemAt("timer")}
        <div className="flex flex-col">
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm">
            Warm-up
            <input
              type="checkbox"
              role="switch"
              checked={draft.isWarmup}
              aria-describedby="warmup-hint"
              onChange={(event) => change({ isWarmup: event.target.checked })}
              className="toggle toggle-accent"
            />
          </label>
          <p id="warmup-hint" className="text-xs text-subtle">
            Only the minutes count in the stats, and sessions have no reps or weight to fill in.
            Applies to past sessions too.
          </p>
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
              onRemove={remove}
              onAnnounce={setAnnouncement}
            />
          )}
          <p role="status" className="sr-only">
            {announcement}
          </p>
          {problemAt("exercises")}
          <ExercisePicker
            exercises={known.filter((exercise) => !gone.includes(exercise.id))}
            taken={draft.exercises.map((e) => e.exerciseId)}
            onPick={(exercise) => {
              setProblem(null);
              setDraft((old) => withExercise(old, exercise.id));
            }}
            onCreate={async (name) => {
              const exercise = await ensureExercise(name, fetchImpl);
              setKnown((old) => (old.some((e) => e.id === exercise.id) ? old : [...old, exercise]));
              return exercise;
            }}
          />
        </section>

        {problemAt("save")}
        <div className="flex gap-2">
          <Link href="/training" className="btn btn-outline min-h-11">
            Cancel
          </Link>
          <button type="submit" className="btn btn-primary min-h-11 flex-1" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
        {training && (
          <button
            type="button"
            className="btn btn-ghost min-h-11 gap-2 text-error"
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={18} strokeWidth={1.8} aria-hidden />
            Delete training
          </button>
        )}
      </fieldset>
      {training && (
        <DeleteTrainingDialog
          open={deleting}
          training={training}
          onDeleted={() => router.push("/training")}
          onClose={() => setDeleting(false)}
          fetchImpl={fetchImpl}
        />
      )}
    </form>
  );
}
