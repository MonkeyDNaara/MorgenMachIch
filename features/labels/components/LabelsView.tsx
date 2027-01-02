"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { messageOf, offlineError } from "@/lib/api/client";
import { queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import { createLabel, deleteLabel, getLabelUsage, patchLabel } from "@/lib/api/labels";
import { useLabels, useTasks } from "@/hooks/useServerData";
import { findNameClash } from "@/features/labels/lib/findNameClash";
import { textToSave } from "@/lib/domain/controlCharacters";
import { LABEL_NAME_MAX } from "@/lib/constants/limits";
import { DEFAULT_LABEL_COLOR, type LabelColorHex } from "@/lib/constants/labelColors";
import { FIELD_FOCUS } from "@/lib/styles/fieldFocus";
import type { Label } from "@/lib/types";
import LabelChip from "@/features/labels/components/LabelChip";
import PageHeader from "@/components/ui/PageHeader";
import EmptyState from "@/components/ui/EmptyState";
import LengthHint from "@/components/ui/LengthHint";
import LoadError from "@/components/ui/LoadError";
import ColorSwatchPicker from "@/features/labels/components/ColorSwatchPicker";

type FormMode = { kind: "none" } | { kind: "create" } | { kind: "edit"; label: Label };

/**
 * Labels management page: list, create, edit, delete.
 *
 * On the API since #552: the list is the cached label list; create, rename
 * and delete wait for the server ("Saving…" / "Deleting…", the error stays
 * on the page) and then put the server's answer into the cache. Deleting
 * also refetches tasks and series, which the server takes the label off.
 */
export default function LabelsView() {
  const labelsQuery = useLabels();
  const labels = labelsQuery.data;
  const tasks = useTasks().data;
  const client = useQueryClient();
  // Tasks per label for the row counts (#241) — the same "every task that
  // carries it" count the delete confirmation uses.
  const taskCounts = useMemo(() => {
    if (!tasks) return undefined;
    const counts = new Map<string, number>();
    for (const task of tasks) {
      for (const id of task.labelIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [tasks]);

  const [form, setForm] = useState<FormMode>({ kind: "none" });
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColorHex>(DEFAULT_LABEL_COLOR);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [affectedCount, setAffectedCount] = useState(0);
  // The label whose task count is loading, so a second click doesn't ask again (#564).
  const checkingUsage = useRef<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Auto-revert the "really delete?" confirm state after a few seconds,
  // same pattern as the task drawer's delete confirm (#28).
  useEffect(() => {
    if (!confirmingDeleteId) return;
    const timer = setTimeout(() => setConfirmingDeleteId(null), 3000);
    return () => clearTimeout(timer);
  }, [confirmingDeleteId]);

  function openCreate() {
    setForm({ kind: "create" });
    setName("");
    setColor(DEFAULT_LABEL_COLOR);
    setFormError(null);
  }

  function openEdit(label: Label) {
    setForm({ kind: "edit", label });
    setName(label.name);
    setColor(label.color as LabelColorHex);
    setFormError(null);
  }

  function closeForm() {
    setForm({ kind: "none" });
    setFormError(null);
  }

  // A stored name above the limit (#656) stays as it is, so its color can still be changed.
  const trimmed = textToSave(name);
  const tooLong = trimmed.length > LABEL_NAME_MAX;
  const nameKept = tooLong && form.kind === "edit" && name === form.label.name;
  const canSave = trimmed.length > 0 && (nameKept || !tooLong) && !saving;

  /** Puts the server's label into the cached list and refetches it. */
  function showSaved(saved: Label) {
    client.setQueryData<Label[]>(queryKeys.labels, (list) =>
      list === undefined
        ? undefined
        : list.some((label) => label.id === saved.id)
          ? list.map((label) => (label.id === saved.id ? saved : label))
          : [...list, saved],
    );
    void client.invalidateQueries({ queryKey: queryKeys.labels });
  }

  async function handleSave() {
    if (!canSave || form.kind === "none") return;
    const clash = findNameClash(
      labels ?? [],
      trimmed,
      form.kind === "edit" ? form.label.id : undefined,
    );
    if (clash) {
      setFormError(`A label named “${clash.name}” already exists.`);
      return;
    }
    if (!onlineManager.isOnline()) {
      setFormError(offlineError().message);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      showSaved(
        form.kind === "create"
          ? await createLabel({ name: trimmed, color })
          : await patchLabel(form.label.id, { ...(nameKept ? {} : { name: trimmed }), color }),
      );
      setSaving(false);
      closeForm();
    } catch (saveError) {
      setSaving(false);
      setFormError(messageOf(saveError, "Couldn't save this label — try again."));
      refetchAfterTimeout(client, saveError, queryKeys.labels);
    }
  }

  async function handleDeleteClick(label: Label) {
    if (deletingId || checkingUsage.current === label.id) return;
    setDeleteError(null);
    if (confirmingDeleteId !== label.id) {
      checkingUsage.current = label.id;
      // Another label's Delete may be clicked meanwhile; then only that answer counts.
      const current = () => checkingUsage.current === label.id;
      try {
        const count = await getLabelUsage(label.id);
        if (!current()) return;
        setAffectedCount(count);
        setConfirmingDeleteId(label.id);
      } catch (usageError) {
        if (!current()) return;
        setDeleteError(messageOf(usageError, "Couldn't check this label's tasks — try again."));
      } finally {
        if (current()) checkingUsage.current = null;
      }
      return;
    }
    if (!onlineManager.isOnline()) {
      setDeleteError(offlineError().message);
      setConfirmingDeleteId(null);
      return;
    }
    setDeletingId(label.id);
    try {
      await deleteLabel(label.id);
      client.setQueryData<Label[]>(queryKeys.labels, (list) =>
        list?.filter((item) => item.id !== label.id),
      );
      // The server took the label off every task and series.
      for (const queryKey of [queryKeys.labels, queryKeys.tasks, queryKeys.series]) {
        void client.invalidateQueries({ queryKey });
      }
      if (form.kind === "edit" && form.label.id === label.id) closeForm();
    } catch (removeError) {
      setDeleteError(messageOf(removeError, "Couldn't delete this label — try again."));
      refetchAfterTimeout(client, removeError, queryKeys.labels, queryKeys.tasks, queryKeys.series);
    } finally {
      setDeletingId(null);
      setConfirmingDeleteId(null);
    }
  }

  const sortedLabels = [...(labels ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <PageHeader
        className="pt-2 pb-2"
        title="Labels"
        meta={
          labels && (
            <span className="font-mono text-meta">
              {labels.length} {labels.length === 1 ? "label" : "labels"}
            </span>
          )
        }
        actions={
          form.kind === "none" && (
            <button type="button" onClick={openCreate} className="btn btn-primary btn-sm gap-1">
              <Plus size={14} />
              New label
            </button>
          )
        }
      />

      {form.kind === "create" && (
        <LabelForm
          heading="New label"
          name={name}
          color={color}
          onNameChange={setName}
          onColorChange={setColor}
          onSave={handleSave}
          onCancel={closeForm}
          saving={saving}
          canSave={canSave}
          error={formError}
        />
      )}

      {labels === undefined && labelsQuery.isError && (
        <LoadError message={labelsQuery.error.message} onRetry={() => labelsQuery.refetch()} />
      )}

      {labels === undefined && !labelsQuery.isError && (
        <p className="text-sm text-faint">Loading…</p>
      )}

      {labels !== undefined && labels.length === 0 && form.kind !== "create" && (
        <EmptyState
          icon={Tag}
          title="No labels yet."
          hint="Create one to group tasks by context — Work, Home, Health…"
        />
      )}

      <div className="flex flex-col gap-2">
        {sortedLabels.map((label) =>
          form.kind === "edit" && form.label.id === label.id ? (
            <LabelForm
              key={label.id}
              heading="Edit label"
              name={name}
              color={color}
              onNameChange={setName}
              onColorChange={setColor}
              onSave={handleSave}
              onCancel={closeForm}
              saving={saving}
              canSave={canSave}
              error={formError}
            />
          ) : (
            <div key={label.id} className="flex items-center gap-3 surface-raised p-3">
              <LabelChip name={label.name} color={label.color} />
              <span className="ml-auto font-mono text-meta text-subtle">
                {taskCounts?.get(label.id) ?? 0}{" "}
                {(taskCounts?.get(label.id) ?? 0) === 1 ? "task" : "tasks"}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openEdit(label)}
                  disabled={form.kind !== "none" || deletingId !== null}
                  aria-label={`Edit ${label.name}`}
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors outline-none! hover:bg-line-strong hover:text-base-content focus-visible:shadow-focus disabled:cursor-default disabled:opacity-40"
                >
                  <Pencil size={14} />
                </button>
                {/* One button that turns into the confirmation, so keyboard focus
                    stays on it between the two clicks. */}
                <button
                  type="button"
                  onClick={() => handleDeleteClick(label)}
                  disabled={
                    form.kind !== "none" || (deletingId !== null && deletingId !== label.id)
                  }
                  aria-label={confirmingDeleteId === label.id ? undefined : `Delete ${label.name}`}
                  title={confirmingDeleteId === label.id ? undefined : "Delete"}
                  className={
                    confirmingDeleteId === label.id
                      ? "btn btn-error btn-xs focus-visible:shadow-focus"
                      : "flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-subtle transition-colors outline-none! hover:bg-error/10 hover:text-error focus-visible:shadow-focus disabled:cursor-default disabled:opacity-40"
                  }
                >
                  {deletingId === label.id ? (
                    "Deleting…"
                  ) : confirmingDeleteId === label.id ? (
                    affectedCount === 0 ? (
                      "Really delete?"
                    ) : (
                      `Remove from ${affectedCount} task${affectedCount === 1 ? "" : "s"}?`
                    )
                  ) : (
                    <Trash2 size={14} />
                  )}
                </button>
              </div>
            </div>
          ),
        )}
      </div>

      {deleteError && <p className="text-xs text-error">{deleteError}</p>}
    </div>
  );
}

type LabelFormProps = {
  heading: string;
  name: string;
  color: LabelColorHex;
  onNameChange: (value: string) => void;
  onColorChange: (value: LabelColorHex) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  canSave: boolean;
  error: string | null;
};

/** Shared inline form for both create and edit — only the heading and
 * which repository call handleSave makes actually differ. */
function LabelForm({
  heading,
  name,
  color,
  onNameChange,
  onColorChange,
  onSave,
  onCancel,
  saving,
  canSave,
  error,
}: LabelFormProps) {
  const limitId = useId();
  return (
    <div className="flex flex-col gap-4 surface-panel p-4">
      <span className="text-xs font-medium text-muted">{heading}</span>
      <input
        type="text"
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        placeholder="Label name"
        aria-invalid={textToSave(name).length > LABEL_NAME_MAX || undefined}
        aria-describedby={limitId}
        className={`input w-full ${FIELD_FOCUS}`}
      />
      <LengthHint id={limitId} what="a label name" text={textToSave(name)} max={LABEL_NAME_MAX} />
      <ColorSwatchPicker value={color} onChange={onColorChange} />
      <div className="flex items-center justify-end gap-2">
        {error && <p className="mr-auto text-xs text-error">{error}</p>}
        <button type="button" onClick={onCancel} disabled={saving} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={!canSave}
          className="btn btn-primary btn-sm"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
