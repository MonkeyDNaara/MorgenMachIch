"use client";

import { useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import type { Label, Task } from "@/lib/types";
import { ApiRequestError, offlineError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/queries";
import { useCreateTask } from "@/features/tasks/hooks/useTaskActions";
import { formatQuickAddDue } from "@/features/quick-add/lib/formatQuickAddDue";
import type { QuickAddResult } from "@/features/quick-add/lib/parseQuickAdd";
import QuickAddInput from "@/features/quick-add/components/QuickAddInput";
import { useAddSeries } from "@/features/quick-add/hooks/useAddSeries";
import { newLabelsNote, withNewLabels } from "@/features/quick-add/lib/newLabels";
import { useToast } from "@/components/ui/ToastProvider";

/** Why a just-added task can't be seen where it was added. */
export type QuickAddVisibility = "visible" | "out-of-scope" | "filtered";

type TaskQuickAddProps = {
  /** Due day for text without a date (all-day), or null for the backlog. */
  defaultDate: Date | null;
  /** Where the page would show the task, so the field can say when it won't. */
  visibilityOf: (task: Task) => QuickAddVisibility;
  placeholder?: string;
  /** Id for the input, e.g. for a skip link (#421). */
  inputId?: string;
};

/**
 * The page-level quick-add bar (#205) on /today and /tasks: a
 * QuickAddInput that creates the task. Text without a date gets the
 * page's default — today (or the day drilled into on /today) or the
 * backlog on /tasks — and the field shows that default as a hint.
 *
 * Successful adds are silent when the task appears right there; when it
 * doesn't (another day, the hidden Backlog column, or the current
 * filters), a short note says where it went so it never looks like the
 * add failed. The note clears on the next edit.
 *
 * Text with a recurrence ("Gym every mon 7am", #275) creates a series
 * instead, confirmed by a toast with Undo (useAddSeries); the note rule is
 * the same, checked against the series' first occurrence.
 *
 * On the server since #551: a task shows at once (useCreateTask) and the
 * field clears; if the server refuses, the task disappears again and a toast
 * names it. New `#tags` and series wait for the server first. Offline,
 * nothing is added and the field keeps the text with a note saying so.
 */
export default function TaskQuickAdd({
  defaultDate,
  visibilityOf,
  placeholder = "Add a task… e.g. “Call mom fri 3pm #family !high”",
  inputId,
}: TaskQuickAddProps) {
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const addSeries = useAddSeries();
  const createTask = useCreateTask();
  const client = useQueryClient();
  const { notify } = useToast();

  const defaultIso = defaultDate
    ? new Date(
        defaultDate.getFullYear(),
        defaultDate.getMonth(),
        defaultDate.getDate(),
      ).toISOString()
    : null;
  const defaultHint = defaultIso ? formatQuickAddDue(defaultIso, true, new Date()) : "Backlog";

  async function handleSeries(result: QuickAddResult) {
    try {
      const series = await addSeries(result);
      if (!series) return;
      // Would the first occurrence (on /today) or the series row (on /tasks,
      // a task with a seriesId) show up here? Same check as for tasks.
      const first: Task = {
        id: "",
        title: series.title,
        status: "open",
        priority: series.priority,
        dueDate: series.startDate,
        allDay: series.allDay,
        labelIds: series.labelIds,
        subtasks: [],
        seriesId: series.id,
        createdAt: series.createdAt,
        updatedAt: series.updatedAt,
        completedAt: null,
        sortOrder: null,
      };
      const visibility = visibilityOf(first);
      if (visibility === "visible") return;
      const when = formatQuickAddDue(series.startDate, series.allDay, new Date());
      setMessage({
        kind: "info",
        text:
          visibility === "filtered"
            ? `Series added — hidden by the current filters.`
            : `Series added — first on ${when}, not shown here.`,
      });
    } catch (error) {
      fail(error, "Couldn't add this series — try again.");
    }
  }

  /** Shows why nothing was added and keeps the typed text in the field. */
  function fail(error: unknown, text: string): never {
    const offline = error instanceof ApiRequestError && error.code === "network";
    setMessage({ kind: "error", text: offline ? error.message : text });
    throw error;
  }

  async function handleSubmit(result: QuickAddResult) {
    setMessage(null);
    if (!onlineManager.isOnline()) fail(offlineError(), "");
    if (result.recurrence) return handleSeries(result);
    const dueDate = result.dueDate ?? defaultIso;
    let labelIds = result.labelIds;
    let created: Label[] = [];
    if (result.newLabels.length > 0) {
      try {
        // Unknown #tags become labels first (#283).
        const resolved = await withNewLabels(result);
        labelIds = resolved.result.labelIds;
        created = resolved.created;
        void client.invalidateQueries({ queryKey: queryKeys.labels });
      } catch (error) {
        fail(error, "Couldn't add this task — try again.");
      }
    }
    // Shown at once; a refused create takes it away again with a toast.
    const task: Task = createTask({
      title: result.title,
      priority: result.priority ?? "none",
      dueDate,
      allDay: result.dueDate ? result.allDay : dueDate !== null,
      labelIds,
    });
    // Normal adds stay silent; a created label is worth a toast (typos!).
    if (created.length > 0) notify(`Added “${task.title}”${newLabelsNote(created)}`);

    const visibility = visibilityOf(task);
    if (visibility === "visible") return;
    const where = task.dueDate
      ? `for ${formatQuickAddDue(task.dueDate, task.allDay, new Date())}`
      : "to the backlog";
    setMessage({
      kind: "info",
      text:
        visibility === "filtered"
          ? `Added ${where} — hidden by the current filters.`
          : `Added ${where} — not shown here.`,
    });
  }

  return (
    <div>
      <QuickAddInput
        onSubmit={handleSubmit}
        defaultHint={defaultHint}
        placeholder={placeholder}
        ariaLabel="Quick add a task"
        inputId={inputId}
        onEdit={() => setMessage(null)}
        recurrence
        newLabels
      />
      {message && (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`mt-1.5 text-xs ${message.kind === "error" ? "text-error" : "text-subtle"}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
