"use client";

import { useEffect, useId, useState } from "react";
import { onlineManager, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { X } from "lucide-react";
import { messageOf, offlineError } from "@/lib/api/client";
import { listTasks, loadFreshList, queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import { createTask, patchTask } from "@/lib/api/tasks";
import { createSeries } from "@/lib/api/series";
import { useLabels } from "@/hooks/useServerData";
import { buildDueDateIso, splitDueDateIso } from "@/features/tasks/lib/dueDate";
import { textsToSave, EMPTY_FORM, formSnapshot } from "@/features/tasks/lib/formChanges";
import { computeMonthlyDefaults } from "@/lib/domain/recurrence";
import { textToSave } from "@/lib/domain/controlCharacters";
import { TASK_TITLE_MAX } from "@/lib/constants/limits";
import LengthHint from "@/components/ui/LengthHint";
import { FIELD_FOCUS } from "@/lib/styles/fieldFocus";
import { FIELD_LABEL } from "@/lib/styles/fieldLabel";
import type { Label, Priority, RecurrenceRule, Subtask, Task } from "@/lib/types";
import type { QuickAddResult } from "@/features/quick-add/lib/parseQuickAdd";
import CreateLabelLink from "@/features/labels/components/CreateLabelLink";
import LabelChip from "@/features/labels/components/LabelChip";
import SubtaskEditor from "@/features/tasks/components/drawer/SubtaskEditor";
import PrioritySelector from "@/features/tasks/components/drawer/PrioritySelector";
import RecurrenceRuleBuilder from "@/features/series/components/RecurrenceRuleBuilder";
import QuickAddTitleField from "@/features/quick-add/components/QuickAddTitleField";
import { withNewLabels } from "@/features/quick-add/lib/newLabels";
import { useToast } from "@/components/ui/ToastProvider";
import DateField from "@/components/ui/date-field/DateField";
import { useDrawerForm } from "@/components/ui/SideDrawer";

const NO_LABELS: Label[] = [];

type TaskDrawerPanelProps = {
  /** null = create mode. Otherwise the id of the task being edited. */
  taskId: string | null;
  /** Closes the drawer without asking: after a save or delete. */
  onClose: () => void;
  /** Deletes the task with an Undo toast (#550) — owned by the drawer, which outlives this form. */
  onDelete: (task: Task) => void;
};

type LoadState = "loading" | "ready" | "not-found" | "failed";

/** How long the delete button waits for the second click, like on the labels page. */
const CONFIRM_DELETE_MS = 3000;

const SAVE_FAILED = "Couldn't save this task — check the fields and try again.";

/**
 * The actual form, split out from TaskDrawer so it only exists while the
 * drawer is open — mounted fresh by TaskDrawer each time, unmounted on
 * close. That gives every open a clean slate for free, with no effect
 * needed to reset fields between opens (only to load an existing task in
 * edit mode, which is a legitimate use of an effect).
 *
 * On the API since #550: the task comes from the loaded task list (fetched
 * if it isn't there yet); saving waits for the server, with "Saving…" and
 * the error kept in the drawer. Delete asks once more (#625), then closes the
 * drawer, and the toast offers Undo.
 */
export default function TaskDrawerPanel({ taskId, onClose, onDelete }: TaskDrawerPanelProps) {
  const isEditing = taskId !== null;

  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority>("none");
  const [notes, setNotes] = useState("");
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  // Set when the task being edited is a generated occurrence of a series (#148).
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>({
    frequency: "weekly",
    interval: 1,
    daysOfWeek: [],
  });
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>(isEditing ? "loading" : "ready");
  const [loaded, setLoaded] = useState<Task | null>(null);
  // The form as it was opened, null while the task is still loading (#626).
  const [opened, setOpened] = useState(() => (isEditing ? null : formSnapshot(EMPTY_FORM)));
  const titleId = useId();
  const titleLimitId = useId();
  const client = useQueryClient();

  // Load the existing task once, in edit mode only — from the cached task
  // list, fetched first if it isn't there yet. Create mode has nothing to
  // fetch, so it starts (and stays) "ready".
  useEffect(() => {
    if (!isEditing) return;

    let cancelled = false;
    const find = (tasks: Task[]) => tasks.find((candidate) => candidate.id === taskId);
    // Not in the cached list (made on another device since)? Ask the server once.
    const lookUp = loadFreshList(client, queryKeys.tasks, () => listTasks()).then((tasks) =>
      find(tasks)
        ? tasks
        : client.fetchQuery({
            queryKey: queryKeys.tasks,
            staleTime: 0,
            queryFn: () => listTasks(),
          }),
    );
    lookUp.then(
      (tasks) => {
        if (cancelled) return;
        const task = find(tasks);
        if (!task) {
          setLoadState("not-found");
          return;
        }
        setLoaded(task);
        setTitle(task.title);
        setPriority(task.priority);
        setNotes(task.notes ?? "");
        setLabelIds(task.labelIds);
        setSubtasks(task.subtasks);
        setSeriesId(task.seriesId);
        const { date, time } = splitDueDateIso(task.dueDate);
        setDueDate(date);
        setDueTime(time);
        setAllDay(task.allDay);
        setOpened(
          formSnapshot({
            title: task.title,
            priority: task.priority,
            notes: task.notes ?? "",
            labelIds: task.labelIds,
            subtasks: task.subtasks,
            dueDate: date,
            dueTime: time,
            allDay: task.allDay,
            recurrence: null,
          }),
        );
        setLoadState("ready");
      },
      (loadError: unknown) => {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : SAVE_FAILED);
        setLoadState("failed");
      },
    );

    return () => {
      cancelled = true;
    };
  }, [client, isEditing, taskId]);

  const labels = useLabels().data;
  const { notify } = useToast();

  // Apply on the create-mode title field (#206): copy what quick-add
  // parsed into the form. Labels are added to any already picked; date,
  // time and priority only change when the text contained them. A
  // recurrence (#276) turns on Repeat and fills the rule builder; the due
  // date then holds the series' first occurrence, the start the builder
  // and the save path (startDate) already use. Unknown #tags (#283) are
  // created as labels right here — Apply is the explicit step — and then
  // picked like any other label.
  function applyQuickAdd(result: QuickAddResult) {
    setTitle(result.title);
    if (result.dueDate) {
      const { date, time } = splitDueDateIso(result.dueDate);
      setDueDate(date);
      setDueTime(result.allDay ? "" : time);
      setAllDay(result.allDay);
    }
    if (result.labelIds.length > 0) {
      setLabelIds((prev) => [...prev, ...result.labelIds.filter((id) => !prev.includes(id))]);
    }
    if (result.priority) setPriority(result.priority);
    if (result.recurrence) {
      setRepeatEnabled(true);
      setRecurrence(result.recurrence);
    }
    if (result.newLabels.length > 0) {
      withNewLabels(result).then(
        ({ result: resolved, created }) => {
          void client.invalidateQueries({ queryKey: queryKeys.labels });
          setLabelIds((prev) => [...prev, ...resolved.labelIds.filter((id) => !prev.includes(id))]);
          if (created.length > 0) {
            const names = created.map((label) => `“${label.name}”`).join(", ");
            notify(`New label${created.length > 1 ? "s" : ""} ${names}`);
          }
        },
        (labelError: unknown) =>
          notify(messageOf(labelError, "Couldn't create the new label — try again")),
      );
    }
  }

  function toggleLabel(id: string) {
    setLabelIds((prev) =>
      prev.includes(id) ? prev.filter((labelId) => labelId !== id) : [...prev, id],
    );
  }

  // Repeat only offered when creating (see TaskDrawerPanel scope note
  // below) — toggling it on seeds a sensible default (this task's own
  // weekday) rather than an empty, unsaveable weekly rule.
  function handleRepeatToggle(checked: boolean) {
    setRepeatEnabled(checked);
    if (checked && dueDate && (recurrence.daysOfWeek?.length ?? 0) === 0) {
      const weekday = new Date(`${dueDate}T00:00`).getDay();
      setRecurrence((prev) => ({ ...prev, daysOfWeek: [weekday] }));
    }
  }

  // Fills the monthly-mode fields with a sensible default (derived from
  // the due date) the moment frequency switches to "monthly" and no
  // mode has been picked yet, so the builder never shows an unset
  // monthly rule.
  function handleRecurrenceChange(rule: RecurrenceRule) {
    if (rule.frequency === "monthly" && rule.monthlyMode === undefined && dueDate) {
      const dueDateIso = buildDueDateIso(dueDate, dueTime, allDay) ?? new Date().toISOString();
      setRecurrence({ ...rule, monthlyMode: "dayOfMonth", ...computeMonthlyDefaults(dueDateIso) });
      return;
    }
    setRecurrence(rule);
  }

  const busy = saving;
  const current = formSnapshot({
    title,
    priority,
    notes,
    labelIds,
    subtasks,
    dueDate,
    dueTime,
    allDay,
    recurrence: repeatEnabled ? recurrence : null,
  });
  const requestClose = useDrawerForm({ dirty: opened !== null && current !== opened, busy });
  // Mirrors RecurrenceRuleSchema's own refine() checks so an invalid
  // weekly rule (no day selected) disables Save instead of failing with
  // the generic error message below.
  const recurrenceValid =
    !repeatEnabled || recurrence.frequency !== "weekly" || (recurrence.daysOfWeek?.length ?? 0) > 0;
  const texts = textsToSave({ title, subtasks }, loaded);
  const canSave =
    loadState === "ready" &&
    textToSave(title).length > 0 &&
    !texts.tooLong &&
    !busy &&
    (!repeatEnabled || dueDate.trim().length > 0) &&
    recurrenceValid;

  /**
   * Puts the saved task into the cached list at once, then refetches the lists it touches.
   * No list loaded yet → only the refetch: a list of just this task would look complete.
   */
  function showSaved(task: Task | null, extra: QueryKey[] = []) {
    if (task) {
      client.setQueryData<Task[]>(queryKeys.tasks, (tasks) =>
        tasks === undefined
          ? undefined
          : tasks.some((t) => t.id === task.id)
            ? tasks.map((t) => (t.id === task.id ? task : t))
            : [...tasks, task],
      );
    }
    for (const queryKey of [queryKeys.tasks, ...extra]) {
      void client.invalidateQueries({ queryKey });
    }
  }

  // Waits for the server (#550, decision 5 of #314): "Saving…" while the
  // request runs, and a refused save keeps the drawer open with the reason.
  async function handleSave() {
    if (!canSave) return;
    if (!onlineManager.isOnline()) {
      setError(offlineError().message);
      return;
    }
    setSaving(true);
    setError(null);
    const dueDateIso = buildDueDateIso(dueDate, dueTime, allDay);
    try {
      if (isEditing) {
        // Status is deliberately left out of the patch so editing never
        // clobbers it with a drawer default. Empty notes clear them.
        showSaved(
          await patchTask(taskId, {
            ...(texts.title && { title: textToSave(title) }),
            priority,
            notes: textToSave(notes),
            labelIds,
            ...(texts.subtasks && {
              subtasks: subtasks.map(({ id, title, done }) => ({ id, title, done })),
            }),
            dueDate: dueDateIso,
            allDay,
          }),
        );
      } else if (repeatEnabled) {
        // Recurring: the server creates the series and its occurrences.
        await createSeries({
          title: textToSave(title),
          ...(textToSave(notes) ? { notes: textToSave(notes) } : {}),
          priority,
          labelIds,
          subtaskTemplate: subtasks.map((subtask) => ({ title: subtask.title })),
          recurrence,
          startDate: dueDateIso ?? new Date().toISOString(),
          allDay,
          active: true,
        });
        showSaved(null, [queryKeys.series]);
      } else {
        showSaved(
          await createTask({
            title: textToSave(title),
            ...(textToSave(notes) ? { notes: textToSave(notes) } : {}),
            priority,
            dueDate: dueDateIso,
            allDay,
            labelIds,
            subtasks: subtasks.map(({ title, done }) => ({ title, done })),
          }),
        );
      }
      onClose();
    } catch (saveError) {
      setSaving(false);
      setError(messageOf(saveError, SAVE_FAILED));
      refetchAfterTimeout(client, saveError, queryKeys.tasks, queryKeys.series);
    }
  }

  useEffect(() => {
    if (!confirmingDelete) return;
    const timer = setTimeout(() => setConfirmingDelete(false), CONFIRM_DELETE_MS);
    return () => clearTimeout(timer);
  }, [confirmingDelete]);

  // The first click only asks (#625). The second one closes the drawer, the
  // task disappears and the toast offers Undo (#550).
  function handleDeleteClick() {
    if (!loaded || busy) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    onDelete(loaded);
    onClose();
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight">
          {isEditing ? "Edit Task" : "New Task"}
        </h2>
        <button
          type="button"
          onClick={() => requestClose()}
          disabled={busy}
          aria-label="Close"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-base-300 text-muted shadow-raised-sm outline-none! transition-colors hover:text-base-content focus-visible:shadow-focus disabled:opacity-40"
        >
          <X size={16} />
        </button>
      </div>

      {loadState === "loading" && <p className="flex-1 text-sm text-faint">Loading task…</p>}

      {loadState === "failed" && (
        <p role="alert" className="flex-1 text-sm text-faint">
          This task couldn&apos;t be loaded — {error}
        </p>
      )}

      {loadState === "not-found" && (
        <p className="flex-1 text-sm text-faint">
          This task couldn&apos;t be found — it may have been deleted.
        </p>
      )}

      {loadState === "ready" && (
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto">
          {/* SideDrawer focuses this field when a new task opens (#440). */}
          <div className="flex flex-col gap-1.5" data-autofocus>
            <label htmlFor={titleId} className={FIELD_LABEL}>
              Title
            </label>
            {isEditing ? (
              <>
                <input
                  id={titleId}
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="What needs to be done?"
                  aria-invalid={textToSave(title).length > TASK_TITLE_MAX || undefined}
                  aria-describedby={titleLimitId}
                  className={`input w-full ${FIELD_FOCUS}`}
                />
                <LengthHint
                  id={titleLimitId}
                  what="a title"
                  text={textToSave(title)}
                  max={TASK_TITLE_MAX}
                />
              </>
            ) : (
              // Create mode parses the title like the quick-add bars (#206),
              // recurrences included (#276).
              <QuickAddTitleField
                id={titleId}
                value={title}
                onChange={setTitle}
                labels={labels ?? NO_LABELS}
                onApply={applyQuickAdd}
                placeholder="What needs to be done? e.g. “Call mom fri 3pm #family”"
                recurrence
                newLabels
              />
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Priority</span>
            <PrioritySelector value={priority} onChange={setPriority} />
          </div>

          <label className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Notes</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={4}
              placeholder="Add notes (Markdown supported)…"
              className={`textarea w-full ${FIELD_FOCUS}`}
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Subtasks</span>
            <SubtaskEditor subtasks={subtasks} onChange={setSubtasks} />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Labels</span>
            {labels === undefined ? (
              <p className="text-sm text-faint">Loading…</p>
            ) : labels.length === 0 ? (
              <p className="text-sm text-faint">
                No labels yet — <CreateLabelLink leave={requestClose} />.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {labels.map((label) => {
                  const selected = labelIds.includes(label.id);
                  return (
                    <button
                      key={label.id}
                      type="button"
                      onClick={() => toggleLabel(label.id)}
                      aria-pressed={selected}
                      className={`cursor-pointer rounded-full outline-none! transition-opacity ${
                        selected ? "opacity-100" : "opacity-40 hover:opacity-70"
                      }`}
                    >
                      <LabelChip name={label.name} color={label.color} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <span className={FIELD_LABEL}>Due date</span>
            <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3">
              <DateField
                value={dueDate}
                onChange={setDueDate}
                label="Due date"
                clearable={!repeatEnabled}
                showLateHint
              />
              <input
                type="time"
                value={dueTime}
                onChange={(event) => setDueTime(event.target.value)}
                disabled={allDay}
                aria-label="Due time"
                className={`input w-full disabled:opacity-40 ${FIELD_FOCUS}`}
              />
              <label className="col-span-2 flex w-full cursor-pointer items-center justify-between gap-2 text-sm text-base-content/70">
                All day
                <input
                  type="checkbox"
                  role="switch"
                  checked={allDay}
                  onChange={(event) => setAllDay(event.target.checked)}
                  className="toggle toggle-sm toggle-accent"
                />
              </label>
            </div>
          </div>

          {/* Repeat is create-only for now — retrofitting an existing
                task into a recurring series (or splitting an
                already-generated occurrence back out of one) is a
                separate concern for a later issue (#63/#148). */}
          {!isEditing && (
            <div className="flex flex-col gap-1.5">
              <label className="flex cursor-pointer items-center justify-between">
                <span className={FIELD_LABEL}>Repeat</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={repeatEnabled}
                  onChange={(event) => handleRepeatToggle(event.target.checked)}
                  className="toggle toggle-sm toggle-accent"
                />
              </label>
              {repeatEnabled &&
                (dueDate ? (
                  <RecurrenceRuleBuilder value={recurrence} onChange={handleRecurrenceChange} />
                ) : (
                  <p className="text-xs text-faint">
                    Pick a due date above to set a repeat schedule.
                  </p>
                ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            {isEditing && loadState === "ready" && seriesId !== null && (
              <p className="max-w-[16rem] text-xs text-faint">
                Recurring occurrences can&apos;t be deleted one by one — use Skip to drop this one,
                or delete the whole series from /tasks.
              </p>
            )}
            {isEditing && loadState === "ready" && seriesId === null && (
              // One button that turns into the question, so keyboard focus stays on it.
              <button
                type="button"
                onClick={handleDeleteClick}
                disabled={busy}
                className={`btn btn-sm ${confirmingDelete ? "btn-error" : "btn-ghost text-error"}`}
              >
                {confirmingDelete ? "Really delete?" : "Delete"}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => requestClose()}
              disabled={busy}
              className="btn btn-ghost btn-sm"
            >
              {loadState === "not-found" || loadState === "failed" ? "Close" : "Cancel"}
            </button>
            {loadState !== "not-found" && loadState !== "failed" && (
              <button
                type="button"
                onClick={handleSave}
                disabled={!canSave}
                className="btn btn-primary btn-sm"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            )}
          </div>
        </div>
        {error && loadState !== "failed" && (
          <p role="alert" className="text-right text-xs text-error">
            {error}
          </p>
        )}
      </div>
    </>
  );
}
