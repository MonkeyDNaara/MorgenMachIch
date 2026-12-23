"use client";

import { useId, useState } from "react";
import { closestCenter, DndContext, DragOverlay } from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import DragHandle from "@/features/dnd/components/DragHandle";
import { useAppSensors } from "@/features/dnd/hooks/useAppSensors";
import { createListAnnouncements } from "@/features/dnd/lib/announcements";
import NumberField from "@/features/training/components/NumberField";
import { formatWeight, parseReps, parseWeight } from "@/features/training/lib/numberInput";
import type { DraftExercise } from "@/features/training/lib/trainingDraft";
import { REPS_MAX } from "@/lib/types/training";
import { REDUCED_MOTION, useMediaQuery } from "@/hooks/useMediaQuery";

type TrainingExerciseListProps = {
  exercises: DraftExercise[];
  nameOf: (exerciseId: string) => string;
  onMove: (from: number, to: number) => void;
  onChange: (key: string, patch: Partial<Pick<DraftExercise, "reps" | "weightKg">>) => void;
  onRemove: (key: string) => void;
  /** Read out by the editor's live region, which stays when the last row goes. */
  onAnnounce: (text: string) => void;
};

/**
 * The exercises of a training in order (#572): drag a row by its grip, or use the arrows. The
 * same drag & drop as the task lists (#355), so touch, mouse and keyboard work alike.
 */
export default function TrainingExerciseList({
  exercises,
  nameOf,
  onMove,
  onChange,
  onRemove,
  onAnnounce,
}: TrainingExerciseListProps) {
  const dndId = useId();
  const sensors = useAppSensors({ coordinateGetter: sortableKeyboardCoordinates });
  const reducedMotion = useMediaQuery(REDUCED_MOTION);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const keys = exercises.map((exercise) => exercise.key);
  const titleOf = (key: string | number) => {
    const exercise = exercises.find((e) => e.key === key);
    return exercise ? nameOf(exercise.exerciseId) : "exercise";
  };

  function step(from: number, to: number) {
    if (to < 0 || to >= exercises.length) return;
    onMove(from, to);
    onAnnounce(`${nameOf(exercises[from].exerciseId)}: position ${to + 1} of ${exercises.length}`);
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={({ active }) => setActiveKey(String(active.id))}
      onDragCancel={() => setActiveKey(null)}
      onDragEnd={({ active, over }) => {
        setActiveKey(null);
        if (over) onMove(keys.indexOf(String(active.id)), keys.indexOf(String(over.id)));
      }}
      accessibility={{ announcements: createListAnnouncements(titleOf) }}
    >
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>
        <ul aria-label="Exercises" className="flex flex-col gap-2">
          {exercises.map((exercise, index) => (
            <ExerciseRow
              key={exercise.key}
              exercise={exercise}
              name={nameOf(exercise.exerciseId)}
              first={index === 0}
              last={index === exercises.length - 1}
              reducedMotion={reducedMotion}
              onStep={(by) => step(index, index + by)}
              onChange={(patch) => onChange(exercise.key, patch)}
              onRemove={() => onRemove(exercise.key)}
            />
          ))}
        </ul>
      </SortableContext>
      <DragOverlay dropAnimation={reducedMotion ? null : undefined}>
        {activeKey && (
          <div className="flex min-h-14 drag-lifted items-center gap-2 rounded-box bg-base-300 px-3">
            <DragHandle title={titleOf(activeKey)} active />
            <span className="truncate font-medium">{titleOf(activeKey)}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

type ExerciseRowProps = {
  exercise: DraftExercise;
  name: string;
  first: boolean;
  last: boolean;
  reducedMotion: boolean;
  onStep: (by: -1 | 1) => void;
  onChange: (patch: Partial<Pick<DraftExercise, "reps" | "weightKg">>) => void;
  onRemove: () => void;
};

const ICON_BUTTON = "btn btn-ghost btn-square min-h-11 min-w-11";

function ExerciseRow({
  exercise,
  name,
  first,
  last,
  reducedMotion,
  onStep,
  onChange,
  onRemove,
}: ExerciseRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: exercise.key, transition: reducedMotion ? null : undefined });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      // While lifted, the row's place becomes the sunken slot it will drop into.
      className={`group px-3 py-2 ${isDragging ? "drop-slot [&>*]:invisible" : "surface-panel"}`}
    >
      <div className="flex items-center gap-2">
        <DragHandle
          title={name}
          handleRef={setActivatorNodeRef}
          dragProps={{ ...attributes, ...listeners }}
          className="min-h-11 min-w-9 pointer-fine:opacity-100"
        />
        <span className="min-w-0 flex-1 font-medium break-words">{name}</span>
        <button
          type="button"
          aria-label={`Remove ${name}`}
          data-remove
          className={`${ICON_BUTTON} text-error`}
          onClick={onRemove}
        >
          <Trash2 size={18} aria-hidden />
        </button>
      </div>
      <div className="flex items-center gap-2 pl-2">
        <label className="flex items-center gap-1.5 text-sm text-muted">
          Reps
          <NumberField
            label={`Reps ${name}`}
            value={exercise.reps}
            inputMode="numeric"
            parse={parseReps}
            limits={`0 to ${REPS_MAX}`}
            placeholder="–"
            onCommit={(reps) => onChange({ reps })}
            className="w-14! px-1 text-base-content"
          />
        </label>
        <label className="flex items-center gap-1.5 text-sm text-muted">
          kg
          <NumberField
            label={`Weight ${name}`}
            value={exercise.weightKg}
            inputMode="decimal"
            parse={parseWeight}
            limits="0 to 999,99"
            format={formatWeight}
            placeholder="–"
            onCommit={(weightKg) => onChange({ weightKg })}
            className="w-16! px-1 text-base-content"
          />
        </label>
        {/* aria-disabled instead of disabled: the focus stays when a row reaches the end. */}
        <span className="ml-auto flex">
          <button
            type="button"
            aria-label={`Move ${name} up`}
            aria-disabled={first}
            className={`${ICON_BUTTON} ${first ? "opacity-35" : ""}`}
            onClick={() => onStep(-1)}
          >
            <ArrowUp size={18} aria-hidden />
          </button>
          <button
            type="button"
            aria-label={`Move ${name} down`}
            aria-disabled={last}
            className={`${ICON_BUTTON} ${last ? "opacity-35" : ""}`}
            onClick={() => onStep(1)}
          >
            <ArrowDown size={18} aria-hidden />
          </button>
        </span>
      </div>
    </li>
  );
}
