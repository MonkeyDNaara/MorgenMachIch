"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Circle, CircleCheck, Inbox, Repeat } from "lucide-react";
import { COMMANDS, type CommandContext } from "@/features/command-palette/lib/commands";
import { messageOf, offlineError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/queries";
import { useTasks } from "@/hooks/useServerData";
import { useCreateTask, usePatchTask } from "@/features/tasks/hooks/useTaskActions";
import type { Label, Task } from "@/lib/types";
import { formatDueDate } from "@/features/tasks/lib/formatDueDate";
import { formatQuickAddDue } from "@/features/quick-add/lib/formatQuickAddDue";
import { isQuickAddTooLong } from "@/features/quick-add/lib/isQuickAddTooLong";
import type { QuickAddResult } from "@/features/quick-add/lib/parseQuickAdd";
import { tokenColor, tokenLabel } from "@/features/quick-add/lib/tokenDisplay";
import { useTaskDrawer } from "@/features/tasks/components/drawer/TaskDrawerProvider";
import { commandIcon } from "@/features/command-palette/components/commandIcons";
import { leaveOpenDrawer } from "@/components/ui/SideDrawer";
import { useToast } from "@/components/ui/ToastProvider";
import { useAddSeries } from "@/features/quick-add/hooks/useAddSeries";
import { newLabelsNote, withNewLabels } from "@/features/quick-add/lib/newLabels";
import { writeThemePreference } from "@/features/theme/lib/themePreference";
import type { PaletteItem } from "@/features/command-palette/types";

/** Done tasks still show up, but below every open match. */
const DONE_PENALTY = 20;

/**
 * Everything the palette can list for the current query: the command
 * registry (`lib/commands`, #196) plus, while something is typed, the
 * user's tasks and an Add action (#197). Since #204 the Add action uses
 * the quick-add parse of the query: "Call mom fri 3pm #family !high"
 * adds "Call mom" with that date, label and priority, and only a task
 * without a date lands in the backlog. Since #275 a recurrence ("Gym every
 * mon 7am") turns it into "Add series", created via useAddSeries.
 *
 * Tasks come from the cached task list (#551), so completing one with
 * Cmd/Ctrl+Enter updates its row in place; adding and ticking off are
 * instant like on the cards (useCreateTask, usePatchTask). Recurring occurrences are left out — a
 * series would list dozens of identical titles; they stay reachable via
 * Today and Tasks.
 */
export function usePaletteItems(
  query: string,
  quickAdd: QuickAddResult,
  labels: Label[],
  showLearn = false,
): PaletteItem[] {
  const router = useRouter();
  const { openTaskDrawer } = useTaskDrawer();
  const { notify } = useToast();
  const addSeries = useAddSeries();
  const createTask = useCreateTask();
  const { mutate: patch } = usePatchTask();
  const client = useQueryClient();
  const tasks = useTasks().data;

  return useMemo(() => {
    const toggle = (task: Task) =>
      patch({
        id: task.id,
        patch: { status: task.status === "done" ? "open" : "done" },
        errorMessage: `Couldn't update “${task.title}”.`,
      });
    const context: CommandContext = {
      // The palette opens over a drawer too: these leave it, after its question (#626).
      navigate: (path) => leaveOpenDrawer(() => router.push(path)),
      openNewTask: () => leaveOpenDrawer(() => openTaskDrawer()),
      setTheme: writeThemePreference,
    };
    const items: PaletteItem[] = COMMANDS.filter((command) => !command.ownerOnly || showLearn).map(
      (command) => ({
        id: command.id,
        kind: "command",
        label: command.label,
        group: command.group,
        keywords: command.keywords,
        icon: commandIcon(command.id),
        hint: command.hint,
        run: () => command.run(context),
      }),
    );

    if (!query.trim()) return items;

    // Only tokens and no title ("fri #family") can't become a task, a text above a limit neither
    // (#656): the palette closes before the server answers, so the typed text would be lost.
    const { title, dueDate, allDay, priority, tokens, recurrence } = quickAdd;
    const chips = tokens.map((token) => ({
      key: `${token.id}@${token.start}`,
      text: tokenLabel(token, labels, new Date()),
      color: tokenColor(token, labels),
    }));
    const canAdd = title !== "" && !isQuickAddTooLong(quickAdd);
    if (canAdd && recurrence) {
      // "Gym every mon 7am" (#275): a series, confirmed by useAddSeries' toast.
      items.push({
        id: "add-task",
        kind: "command",
        label: `Add series “${title}”`,
        group: "Actions",
        icon: Repeat,
        pinned: true,
        preferred: true,
        chips,
        run: () => {
          addSeries(quickAdd).catch((error: unknown) =>
            notify(messageOf(error, `Couldn't add “${title}” — try again`)),
          );
        },
      });
    } else if (canAdd) {
      const now = new Date();
      const where = dueDate ? `for ${formatQuickAddDue(dueDate, allDay, now)}` : "to the backlog";
      items.push({
        id: "add-task",
        kind: "command",
        label: dueDate ? `Add “${title}”` : `Add “${title}” to backlog`,
        group: "Actions",
        icon: dueDate ? CalendarPlus : Inbox,
        pinned: true,
        preferred: tokens.length > 0,
        chips,
        run: async () => {
          if (!onlineManager.isOnline()) {
            notify(offlineError().message);
            return;
          }
          try {
            // Unknown #tags become labels first (#283).
            const { result: resolved, created } = await withNewLabels(quickAdd);
            if (created.length > 0) void client.invalidateQueries({ queryKey: queryKeys.labels });
            // Shown at once; if the server refuses, the hook's toast replaces this one.
            createTask({
              title,
              priority: priority ?? "none",
              dueDate,
              allDay: dueDate ? allDay : false,
              labelIds: resolved.labelIds,
            });
            notify(`Added “${title}” ${where}${newLabelsNote(created)}`);
          } catch (error) {
            notify(messageOf(error, `Couldn't add “${title}” — try again`));
          }
        },
      });
    }

    for (const task of tasks ?? []) {
      if (task.seriesId !== null || task.status === "skipped") continue;
      items.push(taskItem(task, openTaskDrawer, toggle));
    }
    return items;
  }, [
    router,
    openTaskDrawer,
    notify,
    addSeries,
    createTask,
    patch,
    client,
    tasks,
    query,
    quickAdd,
    labels,
    showLearn,
  ]);
}

function taskItem(
  task: Task,
  openTaskDrawer: (taskId?: string) => void,
  toggle: (task: Task) => void,
): PaletteItem {
  const done = task.status === "done";
  return {
    id: `task-${task.id}`,
    kind: "task",
    label: task.title,
    group: "Tasks",
    icon: done ? CircleCheck : Circle,
    hint: task.dueDate ? formatDueDate(task.dueDate, task.allDay) : "backlog",
    priority: task.priority,
    muted: done,
    rankPenalty: done ? DONE_PENALTY : 0,
    run: () => leaveOpenDrawer(() => openTaskDrawer(task.id)),
    alternate: {
      label: done ? `Marked “${task.title}” as not done` : `Marked “${task.title}” as done`,
      // Same toggle as the card's status circle.
      run: () => toggle(task),
    },
  };
}
