"use client";

import { useEffect, useId, useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { messageOf, offlineError } from "@/lib/api/client";
import { listSeries, loadFreshList, queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import {
  deleteSeries,
  getSeriesOccurrences,
  patchSeries,
  type OccurrenceCounts,
  type SeriesOccurrences,
} from "@/lib/api/series";
import { useLabels } from "@/hooks/useServerData";
import { buildDueDateIso, splitDueDateIso } from "@/features/tasks/lib/dueDate";
import { textsToSave, formSnapshot } from "@/features/tasks/lib/formChanges";
import { computeMonthlyDefaults } from "@/lib/domain/recurrence";
import { textToSave } from "@/lib/domain/controlCharacters";
import { TASK_TITLE_MAX } from "@/lib/constants/limits";
import LengthHint from "@/components/ui/LengthHint";
import { FIELD_FOCUS } from "@/lib/styles/fieldFocus";
import { FIELD_LABEL } from "@/lib/styles/fieldLabel";
import type { Priority, RecurrenceRule, Subtask, TaskSeries } from "@/lib/types";
import CreateLabelLink from "@/features/labels/components/CreateLabelLink";
import LabelChip from "@/features/labels/components/LabelChip";
import SubtaskEditor from "@/features/tasks/components/drawer/SubtaskEditor";
import PrioritySelector from "@/features/tasks/components/drawer/PrioritySelector";
import RecurrenceRuleBuilder from "@/features/series/components/RecurrenceRuleBuilder";
import { useDrawerForm } from "@/components/ui/SideDrawer";
import { APP_LOCALE } from "@/lib/constants/locale";

type SeriesDrawerPanelProps = {
  seriesId: string;
  /** Closes the drawer without asking: after a save or delete. */
  onClose: () => void;
};

type LoadState = "loading" | "ready" | "not-found" | "failed";

/**
 * The series-edit form (#63) — mounted fresh by SeriesDrawer on every
 * open, same pattern as TaskDrawerPanel. Edits the template only
 * (title, priority, notes, labels, subtasks, time of day, recurrence
 * rule); the anchor date is shown read-only because it fixes which days
 * the recurrence pattern counts from and past occurrences already
 * reflect it. Saving also regenerates the series' open future
 * occurrences.
 *
 * On the API since #552: the series comes from the cached series list
 * (fetched if it isn't there yet); save and delete wait for the server
 * ("Saving…" / "Deleting…", the error stays in the drawer) and then
 * refetch the tasks too, because the server changes the occurrences.
 */
export default function SeriesDrawerPanel({ seriesId, onClose }: SeriesDrawerPanelProps) {
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority>("none");
  const [notes, setNotes] = useState("");
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [anchorDate, setAnchorDate] = useState("");
  const [startDateIso, setStartDateIso] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>({
    frequency: "weekly",
    interval: 1,
    daysOfWeek: [],
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // null = not choosing; otherwise the counts shown on the delete choice
  // panel (#148), loaded when the panel opens.
  const [deleteCounts, setDeleteCounts] = useState<OccurrenceCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  // The form as it was opened, null while the series is still loading (#626).
  const [opened, setOpened] = useState<string | null>(null);
  // The stored texts: a longer one from before the limit is only sent if changed (#656).
  const [stored, setStored] = useState<Parameters<typeof textsToSave>[1]>(null);
  const titleId = useId();
  const client = useQueryClient();

  // Load the series once — from the cached series list, fetched first if it
  // isn't there yet, and asked again once if the id isn't in it (made on
  // another device since).
  useEffect(() => {
    let cancelled = false;
    const find = (list: TaskSeries[]) => list.find((candidate) => candidate.id === seriesId);
    const lookUp = loadFreshList(client, queryKeys.series, () => listSeries()).then((list) =>
      find(list)
        ? list
        : client.fetchQuery({
            queryKey: queryKeys.series,
            staleTime: 0,
            queryFn: () => listSeries(),
          }),
    );
    lookUp.then(
      (list) => {
        if (cancelled) return;
        const series = find(list);
        if (!series) {
          setLoadState("not-found");
          return;
        }
        setTitle(series.title);
        setPriority(series.priority);
        setNotes(series.notes ?? "");
        setLabelIds(series.labelIds);
        setSubtasks(
          series.subtaskTemplate.map((template) => ({
            id: crypto.randomUUID(),
            title: template.title,
            done: false,
          })),
        );
        const templates = series.subtaskTemplate.map(({ title }) => ({ title, done: false }));
        setStored({ title: series.title, subtasks: templates });
        const { date, time } = splitDueDateIso(series.startDate);
        setAnchorDate(date);
        setStartDateIso(series.startDate);
        setDueTime(time);
        setAllDay(series.allDay);
        setRecurrence(series.recurrence);
        setOpened(
          formSnapshot({
            title: series.title,
            priority: series.priority,
            notes: series.notes ?? "",
            labelIds: series.labelIds,
            subtasks: templates,
            dueDate: date,
            dueTime: time,
            allDay: series.allDay,
            recurrence: series.recurrence,
          }),
        );
        setLoadState("ready");
      },
      (loadError: unknown) => {
        if (cancelled) return;
        setError(messageOf(loadError, "Couldn't load this series — try again."));
        setLoadState("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, seriesId]);

  const labels = useLabels().data;

  /** After a save or delete: the series list from the server, and the tasks it generated. */
  function refetchAfterChange() {
    for (const queryKey of [queryKeys.series, queryKeys.tasks]) {
      void client.invalidateQueries({ queryKey });
    }
  }

  function toggleLabel(id: string) {
    setLabelIds((prev) =>
      prev.includes(id) ? prev.filter((labelId) => labelId !== id) : [...prev, id],
    );
  }

  // Same guard as the task drawer: switching to monthly seeds a valid
  // mode/day (derived from the series' anchor date) so the builder never
  // shows an unset monthly rule.
  function handleRecurrenceChange(rule: RecurrenceRule) {
    if (rule.frequency === "monthly" && rule.monthlyMode === undefined) {
      setRecurrence({
        ...rule,
        monthlyMode: "dayOfMonth",
        ...computeMonthlyDefaults(startDateIso),
      });
      return;
    }
    setRecurrence(rule);
  }

  const recurrenceValid =
    recurrence.frequency !== "weekly" || (recurrence.daysOfWeek?.length ?? 0) > 0;
  const busy = saving || deleting;
  // A ticked template subtask isn't saved, so it is no change.
  const templates = subtasks.map((subtask) => ({ title: subtask.title, done: false }));
  const current = formSnapshot({
    title,
    priority,
    notes,
    labelIds,
    subtasks: templates,
    dueDate: anchorDate,
    dueTime,
    allDay,
    recurrence,
  });
  const requestClose = useDrawerForm({ dirty: opened !== null && current !== opened, busy });
  const texts = textsToSave({ title, subtasks: templates }, stored);
  const canSave =
    loadState === "ready" &&
    textToSave(title).length > 0 &&
    !texts.tooLong &&
    !busy &&
    recurrenceValid;

  async function handleSave() {
    if (!canSave) return;
    if (!onlineManager.isOnline()) {
      setError(offlineError().message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await patchSeries(seriesId, {
        ...(texts.title && { title: textToSave(title) }),
        // Empty notes clear them (same as the task drawer).
        notes: textToSave(notes),
        priority,
        labelIds,
        ...(texts.subtasks && {
          subtaskTemplate: subtasks.map((subtask) => ({ title: subtask.title })),
        }),
        recurrence,
        // Only the time-of-day changes; the date part stays the original
        // anchor so the recurrence pattern never shifts.
        startDate: buildDueDateIso(anchorDate, dueTime, allDay) ?? startDateIso,
        allDay,
      });
      client.setQueryData<TaskSeries[]>(queryKeys.series, (list) =>
        list?.map((item) => (item.id === saved.id ? saved : item)),
      );
      refetchAfterChange();
      onClose();
    } catch (saveError) {
      setSaving(false);
      setError(messageOf(saveError, "Couldn't save this series — check the fields and try again."));
      refetchAfterTimeout(client, saveError, queryKeys.series, queryKeys.tasks);
    }
  }

  async function handleDeleteClick() {
    if (busy) return;
    setError(null);
    try {
      setDeleteCounts(await getSeriesOccurrences(seriesId));
    } catch (countError) {
      setError(messageOf(countError, "Couldn't load this series' tasks — try again."));
    }
  }

  async function handleDelete(mode: SeriesOccurrences) {
    if (busy) return;
    if (!onlineManager.isOnline()) {
      setError(offlineError().message);
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await deleteSeries(seriesId, mode);
      client.setQueryData<TaskSeries[]>(queryKeys.series, (list) =>
        list?.filter((item) => item.id !== seriesId),
      );
      refetchAfterChange();
      onClose();
    } catch (deleteError) {
      setDeleting(false);
      setError(messageOf(deleteError, "Couldn't delete this series — try again."));
      refetchAfterTimeout(client, deleteError, queryKeys.series, queryKeys.tasks);
    }
  }

  const anchorLabel = anchorDate
    ? new Date(`${anchorDate}T00:00`).toLocaleDateString(APP_LOCALE, {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight">Edit Series</h2>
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

      {loadState === "loading" && <p className="flex-1 text-sm text-faint">Loading series…</p>}

      {loadState === "failed" && (
        <p className="flex-1 text-sm text-faint">This series couldn&apos;t be loaded.</p>
      )}

      {loadState === "not-found" && (
        <p className="flex-1 text-sm text-faint">
          This series couldn&apos;t be found — it may have been deleted.
        </p>
      )}

      {loadState === "ready" && (
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={titleId} className={FIELD_LABEL}>
              Title
            </label>
            <input
              id={titleId}
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What needs to be done?"
              aria-invalid={textToSave(title).length > TASK_TITLE_MAX || undefined}
              aria-describedby={`${titleId}-limit`}
              className={`input w-full ${FIELD_FOCUS}`}
            />
            <LengthHint
              id={`${titleId}-limit`}
              what="a title"
              text={textToSave(title)}
              max={TASK_TITLE_MAX}
            />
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

          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Time</span>
            <div className="flex flex-col gap-2">
              <input
                type="time"
                value={dueTime}
                onChange={(event) => setDueTime(event.target.value)}
                disabled={allDay}
                aria-label="Time of day"
                className={`input w-full disabled:opacity-40 ${FIELD_FOCUS}`}
              />
              <label className="flex w-full cursor-pointer items-center justify-between gap-2 text-sm text-base-content/70">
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
            <p className="text-xs text-faint">
              Series started {anchorLabel} — the start date can&apos;t be changed.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Repeat</span>
            <RecurrenceRuleBuilder value={recurrence} onChange={handleRecurrenceChange} />
          </div>

          <p className="rounded-lg surface-sunken p-3 text-xs text-subtle">
            Saving updates every upcoming open occurrence of this series. Completed and skipped ones
            stay as they are.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        {deleteCounts !== null && (
          <div className="flex flex-col gap-2 rounded-lg bg-base-300 p-3 shadow-raised-sm">
            <p className="text-xs text-muted">Delete this series?</p>
            <button
              type="button"
              onClick={() => handleDelete("upcoming")}
              disabled={busy}
              className="btn btn-error btn-sm h-auto justify-start whitespace-normal py-2 text-left"
            >
              {deleting
                ? "Deleting…"
                : `Delete series + ${deleteCounts.upcoming} upcoming open ${
                    deleteCounts.upcoming === 1 ? "task" : "tasks"
                  }`}
            </button>
            <button
              type="button"
              onClick={() => handleDelete("keep")}
              disabled={busy}
              className="btn btn-ghost btn-sm h-auto justify-start whitespace-normal py-2 text-left text-error"
            >
              Delete series only — keep all {deleteCounts.total}{" "}
              {deleteCounts.total === 1 ? "task" : "tasks"} as standalone
            </button>
            <button
              type="button"
              onClick={() => handleDelete("all")}
              disabled={busy || deleteCounts.total === 0}
              className="btn btn-outline btn-error btn-sm h-auto justify-start whitespace-normal py-2 text-left"
            >
              Delete series + all {deleteCounts.total} {deleteCounts.total === 1 ? "task" : "tasks"}
              , including completed history
            </button>
            <p className="text-xs text-faint">
              Unless you delete everything, completed, skipped and overdue tasks are kept as
              standalone tasks. Deleting everything can&apos;t be undone.
            </p>
            <button
              type="button"
              onClick={() => setDeleteCounts(null)}
              disabled={busy}
              className="btn btn-ghost btn-xs self-end"
            >
              Cancel
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <div>
            {loadState === "ready" && deleteCounts === null && (
              <button
                type="button"
                onClick={handleDeleteClick}
                disabled={busy}
                className="btn btn-ghost btn-sm text-error"
              >
                Delete series
              </button>
            )}
          </div>
          <div className="flex items-center justify-end gap-2">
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
        {error && <p className="text-right text-xs text-error">{error}</p>}
      </div>
    </>
  );
}
