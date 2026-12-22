"use client";

import { Sunrise } from "lucide-react";
import type { Task } from "@/lib/types";
import { snoozeToTomorrow } from "@/features/tasks/lib/snooze";
import { usePatchTask } from "@/features/tasks/hooks/useTaskActions";
import { useOnline } from "@/hooks/useOnline";
import { useToast } from "@/components/ui/ToastProvider";

type SnoozeButtonProps = {
  task: Task;
  /** Overdue cards always show it; otherwise it appears on hover/focus (and always on touch
   * and on narrow cards, #539 — the card's `@container` puts it in its own row there). */
  alwaysVisible: boolean;
};

/**
 * "→ Morgen" (#239): moves an open task to tomorrow, keeping its time of
 * day, then shows a toast with Undo that restores the previous due date.
 * The card decides when it is offered (open, non-recurring, due today or
 * overdue). Instant since #550: if the server refuses, the task goes back
 * to its old day and the error toast replaces this one.
 */
export default function SnoozeButton({ task, alwaysVisible }: SnoozeButtonProps) {
  const { notify } = useToast();
  const { mutate: patch } = usePatchTask();
  const online = useOnline();

  function handleSnooze() {
    if (task.dueDate === null) return;
    const previous = task.dueDate;
    const errorMessage = `Couldn't move “${task.title}”.`;
    patch({
      id: task.id,
      patch: { dueDate: snoozeToTomorrow(previous, task.allDay, new Date()) },
      errorMessage,
    });
    // Offline the hook's own toast says why nothing happened.
    if (!online) return;
    notify(`Moved “${task.title}” to tomorrow`, {
      action: {
        label: "Undo",
        onAction: () => patch({ id: task.id, patch: { dueDate: previous }, errorMessage }),
      },
    });
  }

  return (
    <button
      type="button"
      onClick={handleSnooze}
      aria-label="Move to tomorrow"
      title="Move to tomorrow"
      className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-line-strong px-2.5 text-xs text-primary shadow-raised-sm outline-none! transition-[opacity,color] hover:text-base-content focus-visible:opacity-100 focus-visible:shadow-focus ${
        alwaysVisible
          ? ""
          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 @max-sm:opacity-100 [@media(hover:none)]:opacity-100"
      }`}
    >
      <Sunrise size={13} strokeWidth={2} />
      Morgen
    </button>
  );
}
