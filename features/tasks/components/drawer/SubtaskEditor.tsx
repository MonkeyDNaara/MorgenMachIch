"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import type { Subtask } from "@/lib/types";
import LengthHint from "@/components/ui/LengthHint";
import { removeControlCharacters, textToSave } from "@/lib/domain/controlCharacters";
import { TASK_TITLE_MAX } from "@/lib/constants/limits";
import { FIELD_FOCUS } from "@/lib/styles/fieldFocus";

type SubtaskEditorProps = {
  subtasks: Subtask[];
  onChange: (subtasks: Subtask[]) => void;
};

/**
 * Add/remove/reorder/toggle editor for a task's subtasks, rendered
 * inside TaskDrawerPanel. Fully controlled — every edit calls onChange
 * with the next array; no internal subtasks state, so TaskDrawerPanel
 * stays the single source of truth (same pattern as its labelIds
 * state). Reordering is plain up/down swaps, not drag-and-drop — that's
 * left to the Drag & Drop epic (#133).
 */
export default function SubtaskEditor({ subtasks, onChange }: SubtaskEditorProps) {
  const [newTitle, setNewTitle] = useState("");
  const limitId = useId();
  const added = textToSave(newTitle);
  const canAdd = added.length > 0 && added.length <= TASK_TITLE_MAX;

  function updateSubtask(id: string, patch: Partial<Subtask>) {
    onChange(subtasks.map((subtask) => (subtask.id === id ? { ...subtask, ...patch } : subtask)));
  }

  function removeSubtask(id: string) {
    onChange(subtasks.filter((subtask) => subtask.id !== id));
  }

  function moveSubtask(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= subtasks.length) return;
    const next = [...subtasks];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    onChange(next);
  }

  function addSubtask() {
    if (!canAdd) return;
    onChange([...subtasks, { id: crypto.randomUUID(), title: added, done: false }]);
    setNewTitle("");
  }

  return (
    <div className="flex flex-col gap-2">
      {subtasks.map((subtask, index) => (
        <div key={subtask.id} className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={subtask.done}
              onChange={(event) => updateSubtask(subtask.id, { done: event.target.checked })}
              className="checkbox checkbox-sm"
            />
            <input
              type="text"
              value={subtask.title}
              aria-invalid={
                removeControlCharacters(subtask.title).length > TASK_TITLE_MAX || undefined
              }
              aria-describedby={`${limitId}-${subtask.id}`}
              onChange={(event) => updateSubtask(subtask.id, { title: event.target.value })}
              className={`input input-sm min-w-0 flex-1 ${FIELD_FOCUS} ${
                subtask.done ? "text-faint line-through" : ""
              }`}
            />
            <button
              type="button"
              onClick={() => moveSubtask(index, -1)}
              disabled={index === 0}
              aria-label="Move up"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-faint outline-none! hover:text-base-content disabled:cursor-not-allowed disabled:opacity-20"
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              onClick={() => moveSubtask(index, 1)}
              disabled={index === subtasks.length - 1}
              aria-label="Move down"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-faint outline-none! hover:text-base-content disabled:cursor-not-allowed disabled:opacity-20"
            >
              <ChevronDown size={14} />
            </button>
            <button
              type="button"
              onClick={() => removeSubtask(subtask.id)}
              aria-label="Remove subtask"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-faint outline-none! hover:text-error"
            >
              <X size={14} />
            </button>
          </div>
          <LengthHint
            id={`${limitId}-${subtask.id}`}
            what="a subtask"
            text={removeControlCharacters(subtask.title)}
            max={TASK_TITLE_MAX}
          />
        </div>
      ))}

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={newTitle}
          aria-invalid={added.length > TASK_TITLE_MAX || undefined}
          aria-describedby={`${limitId}-new`}
          onChange={(event) => setNewTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addSubtask();
            }
          }}
          placeholder="Add a subtask…"
          className={`input input-sm min-w-0 flex-1 ${FIELD_FOCUS}`}
        />
        <button
          type="button"
          onClick={addSubtask}
          disabled={!canAdd}
          aria-label="Add subtask"
          className="btn btn-ghost btn-sm btn-square cursor-pointer disabled:opacity-30"
        >
          <Plus size={16} />
        </button>
      </div>
      <LengthHint id={`${limitId}-new`} what="a subtask" text={added} max={TASK_TITLE_MAX} />
    </div>
  );
}
