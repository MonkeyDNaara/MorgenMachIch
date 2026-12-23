"use client";

import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { normalizeExerciseName } from "@/lib/domain/exerciseNames";
import type { Exercise } from "@/lib/types/training";

type ExercisePickerProps = {
  exercises: Exercise[];
  /** Ids already in the lineup; they are not offered again. */
  taken: string[];
  onPick: (exercise: Exercise) => void;
  /** "Create “…”": the exercise for a new name (created on the server). */
  onCreate: (name: string) => Promise<Exercise>;
  /** Why nothing can be added right now; shown when the user tries, and nothing is created. */
  refusal?: string | null;
};

/**
 * Add an exercise (#433): an ARIA combobox over the owner's exercises. Typing filters (a name
 * matches like the server compares names); the last option is "Create “…”" for a new name.
 * Arrow keys move, Enter picks, Escape clears.
 */
export default function ExercisePicker({
  exercises,
  taken,
  onPick,
  onCreate,
  refusal = null,
}: ExercisePickerProps) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const key = normalizeExerciseName(query);
  const matches = query.trim()
    ? exercises
        .filter((e) => !taken.includes(e.id))
        .filter((e) => normalizeExerciseName(e.name).includes(key))
        .slice(0, 6)
    : [];
  const exact = exercises.find((e) => normalizeExerciseName(e.name) === key);
  const canCreate = query.trim().length > 0 && !exact;
  const options = [
    ...matches.map((e) => ({ kind: "pick" as const, exercise: e })),
    ...(canCreate ? [{ kind: "create" as const }] : []),
  ];
  const open = options.length > 0;

  async function choose(index: number) {
    const option = options[index];
    if (!option || busy) return;
    setError(refusal);
    if (refusal) return;
    if (option.kind === "pick") {
      onPick(option.exercise);
      setQuery("");
      return;
    }
    setBusy(true);
    try {
      onPick(await onCreate(query.trim()));
      setQuery("");
    } catch {
      setError("The exercise could not be created. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative flex flex-col gap-1">
      <label className="flex items-center gap-2">
        <Plus size={18} strokeWidth={1.8} aria-hidden className="text-subtle" />
        <span className="sr-only">Add exercise</span>
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          placeholder="Add exercise"
          autoComplete="off"
          value={query}
          disabled={busy}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && open) {
              event.preventDefault();
              setActive((i) => (i + 1) % options.length);
            } else if (event.key === "ArrowUp" && open) {
              event.preventDefault();
              setActive((i) => (i - 1 + options.length) % options.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              void choose(active);
            } else if (event.key === "Escape" && query) {
              event.preventDefault();
              setQuery("");
            }
          }}
          className="input min-h-11 w-full text-base"
        />
      </label>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Exercises"
          className="absolute top-full right-0 left-0 z-10 mt-1 rounded-box border border-line-strong bg-base-300 p-1 shadow-overlay"
        >
          {options.map((option, index) => (
            <li
              key={option.kind === "pick" ? option.exercise.id : "create"}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void choose(index)}
              className={`flex min-h-11 cursor-pointer items-center rounded-field px-3 text-sm ${
                index === active ? "bg-line" : ""
              }`}
            >
              {option.kind === "pick" ? option.exercise.name : `Create “${query.trim()}”`}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </div>
  );
}
