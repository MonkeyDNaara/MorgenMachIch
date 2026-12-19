"use client";

import type { ReactNode } from "react";
import { Check, Minus, Repeat, SkipForward } from "lucide-react";
import type { Label, Task } from "@/lib/types";
import { usePatchTask } from "@/features/tasks/hooks/useTaskActions";
import { isOverdue } from "@/features/tasks/lib/formatDueDate";
import { dueMeta } from "@/features/tasks/lib/dueMeta";
import { formatTaskAge } from "@/lib/domain/backlog";
import { useTaskDrawer } from "@/features/tasks/components/drawer/TaskDrawerProvider";
import LabelChip from "@/features/labels/components/LabelChip";
import SubtaskProgressBar from "@/features/tasks/components/card/SubtaskProgressBar";
import { PRIORITY_DOT_COLORS } from "@/lib/constants/priorityColors";
import PlanForMenu from "@/features/backlog/components/PlanForMenu";
import SnoozeButton from "@/features/tasks/components/card/SnoozeButton";
import { isDueToday } from "@/features/tasks/lib/isDueToday";

type TaskCardProps = {
  task: Task;
  /** Every label in the app (fetched once by TaskList, not per-card) —
   * this card looks up its own subset via task.labelIds. */
  labels: Label[];
  /** Backlog cards (#182) have no due date to show, so they show how
   * long ago the task was added instead. */
  showAge?: boolean;
  /** Backlog cards also get a "Plan for…" menu (#183) to give the task
   * a due date and move it out of the backlog. */
  showPlan?: boolean;
  /** Drag handle rendered before the status circle — only in sortable
   * lists (the Backlog, #73). */
  dragHandle?: ReactNode;
};

/** At most this many label chips render inline; the rest collapse into
 * a "+N" indicator so a task with many labels can't blow out the row. */
const MAX_VISIBLE_LABELS = 2;

/**
 * A single task in card form.
 *
 * Two independent click targets live here: the status circle toggles
 * complete/incomplete in place, and the title/date area opens the drawer
 * in edit mode. They're sibling <button>s inside a plain <div> (not a
 * button-in-a-button) since nested buttons are invalid HTML.
 *
 * A third action — skip (added for #61) — only appears for recurring
 * occurrences (`seriesId` set) that are still open, sitting in the same
 * flex-shrink-0 group as the label chips on the right. Skipping sets
 * `status: "skipped"`; the card renders it like "done" (muted,
 * line-through) but with a dash in the status circle instead of a
 * checkmark, so it doesn't read as "still open."
 *
 * Priority (added for #138) colors the status circle's ring since #232
 * (green/yellow/red from the theme's success/warning/error), replacing
 * the small dot before the title — distinct from labels, which are
 * categorical tags and stay on the right. "None" keeps the neutral ring.
 *
 * The subtask progress bar (added for #134) lives inside the title/date
 * button, below the date, so it's naturally a third stacked line rather
 * than a separate row competing with the label chips for card height.
 *
 * Label chips (added for #118) and the quick actions form one group.
 * Since #537 the card is a container query (`@container`): from `@sm`
 * (24rem) up the group sits right of the title in the same row, as
 * before; on narrower cards (Recurring/Backlog columns, mobile) it moves
 * into its own row under the title — labels left, actions right — so the
 * title keeps the full width. The title shows up to two lines
 * (`line-clamp-2`) and its full text on hover (`title`). Title and group
 * share one column next to the status circle, so the second row lines up
 * with the title without a fixed indent (drag handle or not).
 */
const META_TONE = {
  accent: "text-accent",
  error: "text-error",
  muted: "text-subtle",
} as const;

export default function TaskCard({
  task,
  labels,
  showAge = false,
  showPlan = false,
  dragHandle,
}: TaskCardProps) {
  const { openTaskDrawer } = useTaskDrawer();
  const { mutate: patch } = usePatchTask();
  const done = task.status === "done";
  const skipped = task.status === "skipped";
  const overdue =
    task.status === "open" && task.dueDate !== null && isOverdue(task.dueDate, task.allDay);
  const meta = dueMeta(task, new Date());
  const canSkip = task.seriesId !== null && task.status === "open";
  const canPlan = showPlan && task.dueDate === null && task.status === "open";
  // "→ Morgen" (#239): open, non-recurring tasks due today or overdue.
  // Recurring occurrences keep Skip — a snoozed occurrence would collide
  // with the next generated date.
  const canSnooze =
    task.status === "open" &&
    task.seriesId === null &&
    task.dueDate !== null &&
    (overdue || isDueToday(task.dueDate));

  const taskLabels = labels.filter((label) => task.labelIds.includes(label.id));
  const visibleLabels = taskLabels.slice(0, MAX_VISIBLE_LABELS);
  const overflowCount = taskLabels.length - visibleLabels.length;
  const hasActions = canSkip || canPlan || canSnooze;

  // Instant (#550): the card changes at once and goes back, with a toast, if the server
  // refuses. `completedAt` is the server's.
  function handleToggle() {
    patch({
      id: task.id,
      patch: { status: done ? "open" : "done" },
      errorMessage: `Couldn't update “${task.title}”.`,
    });
  }

  function handleSkip() {
    patch({
      id: task.id,
      patch: { status: "skipped" },
      errorMessage: `Couldn't skip “${task.title}”.`,
    });
  }

  // Priority lives on the checkbox ring (#232) instead of a dot before the
  // title; overdue keeps its red ring, done/skipped tasks drop the color.
  const priorityRing = !done && !skipped && !overdue ? PRIORITY_DOT_COLORS[task.priority] : null;

  return (
    <div className="@container w-full">
      <div
        className={`group flex w-full items-start gap-3 rounded-box border p-3 transition-colors focus-within:shadow-focus! @sm:items-center ${
          done || skipped
            ? "border-line bg-transparent"
            : `surface-raised ${overdue ? "border-error/50" : "border-transparent"}`
        }`}
      >
        {dragHandle}
        <button
          type="button"
          onClick={handleToggle}
          aria-label={done ? "Mark as incomplete" : "Mark as complete"}
          aria-pressed={done}
          className={`flex h-6 w-6 flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-2 outline-none! transition-colors ${
            done
              ? "border-transparent bg-line-strong"
              : skipped
                ? "border-base-content/20"
                : overdue
                  ? "surface-sunken border-error/70 hover:border-error"
                  : priorityRing
                    ? "surface-sunken hover:brightness-125"
                    : "surface-sunken border-base-content/30 hover:border-base-content/60"
          }`}
          style={priorityRing ? { borderColor: priorityRing } : undefined}
        >
          {done && <Check size={14} className="text-base-content/70" />}
          {skipped && <Minus size={14} className="text-faint" />}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-2 @sm:flex-row @sm:items-center @sm:gap-3">
          <button
            type="button"
            onClick={() => openTaskDrawer(task.id)}
            className="min-w-0 flex-1 cursor-pointer text-left outline-none!"
          >
            <span
              title={task.title}
              className={`line-clamp-2 text-body font-medium break-words ${
                done || skipped ? "text-subtle line-through decoration-base-content/30" : ""
              }`}
            >
              {task.title}
            </span>
            {(meta || showAge || task.seriesId) && (
              <span className="mt-1 flex items-center gap-1.5 font-mono text-meta">
                {meta && <span className={META_TONE[meta.tone]}>{meta.text}</span>}
                {!meta && showAge && (
                  <span className="text-subtle">added {formatTaskAge(task.createdAt)}</span>
                )}
                {task.seriesId && (
                  <Repeat size={12} aria-label="Recurring" className="text-faint" />
                )}
              </span>
            )}
            <SubtaskProgressBar subtasks={task.subtasks} />
          </button>
          {(taskLabels.length > 0 || hasActions) && (
            <div className="flex items-center gap-1.5 @sm:ml-auto @sm:flex-shrink-0">
              {taskLabels.length > 0 && (
                <div className="flex items-center gap-1.5">
                  {visibleLabels.map((label) => (
                    <LabelChip key={label.id} name={label.name} color={label.color} size="sm" />
                  ))}
                  {overflowCount > 0 && (
                    <span className="inline-flex items-center rounded-full bg-line-strong px-2 py-0.5 text-[10px] font-medium text-muted">
                      +{overflowCount}
                    </span>
                  )}
                </div>
              )}
              {hasActions && (
                <div className="ml-auto flex items-center gap-1.5">
                  {canSkip && (
                    <button
                      type="button"
                      onClick={handleSkip}
                      aria-label="Skip this occurrence"
                      title="Skip this occurrence"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-faint outline-none! transition-colors hover:bg-line-strong hover:text-base-content/70"
                    >
                      <SkipForward size={14} />
                    </button>
                  )}
                  {canPlan && <PlanForMenu task={task} />}
                  {canSnooze && <SnoozeButton task={task} alwaysVisible={overdue} />}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
