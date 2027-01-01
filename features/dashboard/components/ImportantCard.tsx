"use client";

import { useRef, type MouseEvent } from "react";
import { Bot, Flag, X } from "lucide-react";
import DashboardCard from "@/features/dashboard/components/DashboardCard";
import EmptyState from "@/components/ui/EmptyState";
import PriorityDot from "@/features/tasks/components/card/PriorityDot";
import { useTaskDrawer } from "@/features/tasks/components/drawer/TaskDrawerProvider";
import { formatTime } from "@/features/tasks/lib/formatDueDate";
import { useRemoveEntry } from "@/features/dashboard/hooks/useDashboardActions";
import type { ImportantItem, ImportantTask } from "@/features/dashboard/lib/importantItems";
import Markdown from "@/components/ui/Markdown";
import { useToast } from "@/components/ui/ToastProvider";
import type { DashboardEntry } from "@/lib/types/dashboard";
import { APP_LOCALE } from "@/lib/constants/locale";

/** How many items are listed before "+ n more". */
const MAX_LISTED = 5;
/** Agent entries listed at once, so they never push out every task; the next moves up. */
const MAX_ENTRIES = 3;

const EMPTY_TITLE = "Nothing urgent.";
const EMPTY_HINT = "Morgen can wait.";

type ImportantCardProps = {
  /** undefined while tasks are still loading. */
  items: ImportantItem[] | undefined;
};

/**
 * Dashboard card "Important" (#424): what must not slip today — open
 * high-priority tasks from earlier days ("overdue · Tue"), then today's by
 * time, then today's all-day ones. A compact highlight of tasks that are
 * also in the list below: clicking one opens the task drawer, nothing else.
 * Above them what an agent flagged for today (#427), which can be dismissed.
 * Empty, it shrinks to one line on mobile, where it is the first card.
 */
export default function ImportantCard({ items }: ImportantCardProps) {
  const { openTaskDrawer } = useTaskDrawer();
  const count = items?.length ?? 0;
  const entries = items?.filter((item) => item.kind === "entry").slice(0, MAX_ENTRIES) ?? [];
  const tasks = items?.filter((item) => item.kind === "task") ?? [];
  const listed = [...entries, ...tasks].slice(0, MAX_LISTED);

  return (
    <DashboardCard
      title="Important"
      meta={count > 0 ? <span className="text-error">{count}</span> : undefined}
    >
      {!items ? (
        <div className="min-h-6 md:min-h-16" />
      ) : count === 0 ? (
        <>
          <p className="text-sm text-muted md:hidden">
            {EMPTY_TITLE} {EMPTY_HINT}
          </p>
          <div className="hidden md:block">
            <EmptyState compact icon={Flag} title={EMPTY_TITLE} hint={EMPTY_HINT} />
          </div>
        </>
      ) : (
        <div>
          <ul className="-mx-1.5 flex flex-col">
            {listed.map((item) => {
              if (item.kind === "entry") return <EntryRow key={item.entry.id} entry={item.entry} />;
              return (
                <li key={item.task.id}>
                  <button
                    type="button"
                    onClick={() => openTaskDrawer(item.task.id)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-field px-1.5 py-1 text-left text-sm outline-none hover:bg-line-strong focus-visible:shadow-focus"
                  >
                    <span className="flex w-1.5 shrink-0">
                      <PriorityDot priority={item.task.priority} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.task.title}</span>
                    <WhenLabel item={item} />
                  </button>
                </li>
              );
            })}
          </ul>
          {count > listed.length && (
            <p className="mt-1 text-xs text-subtle">+ {count - listed.length} more</p>
          )}
        </div>
      )}
    </DashboardCard>
  );
}

/** An agent's entry: its text, nothing to open, one button to take it off the dashboard. */
function EntryRow({ entry }: { entry: DashboardEntry }) {
  const { notify } = useToast();
  const row = useRef<HTMLLIElement>(null);
  const byKeyboard = useRef(false);
  const { mutate, isPending } = useRemoveEntry(() => {
    notify("Removed from Important.");
    // The row is about to go; keyboard users continue at its neighbour.
    const next = row.current?.nextElementSibling ?? row.current?.previousElementSibling;
    if (byKeyboard.current) next?.querySelector("button")?.focus();
  });

  const remove = (event: MouseEvent) => {
    if (isPending) return;
    // A click made with the keyboard has no click count.
    byKeyboard.current = event.detail === 0;
    mutate(entry.id);
  };

  return (
    <li ref={row} className="flex items-start gap-2 px-1.5 py-1 text-sm">
      <Bot size={14} className="mt-1 shrink-0 text-subtle" role="img" aria-label="From an agent" />
      <div className="min-w-0 flex-1">
        {entry.title && <p className="font-medium break-words">{entry.title}</p>}
        <Markdown text={entry.body} className={`text-sm ${entry.title ? "text-muted" : ""}`} />
      </div>
      <button
        type="button"
        aria-label={`Dismiss: ${entry.title ?? entry.body.slice(0, 60)}`}
        aria-disabled={isPending}
        onClick={remove}
        className="btn -my-2 -mr-1.5 btn-square min-h-11 min-w-11 btn-ghost btn-sm text-subtle md:-my-1 md:min-h-8 md:min-w-8"
      >
        <X size={14} aria-hidden />
      </button>
    </li>
  );
}

function WhenLabel({ item }: { item: ImportantTask }) {
  const { when, task } = item;
  const base = "shrink-0 font-mono text-meta";
  if (when.type === "overdue") {
    const weekday = when.day.toLocaleDateString(APP_LOCALE, { weekday: "short" });
    return <span className={`${base} text-error`}>overdue · {weekday}</span>;
  }
  if (when.type === "time" && task.dueDate) {
    return (
      <span className={`${base} ${when.late ? "text-error" : "text-accent"}`}>
        {formatTime(task.dueDate)}
      </span>
    );
  }
  return <span className={`${base} text-faint`}>all day</span>;
}
