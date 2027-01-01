"use client";

import { useId, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import LoadError from "@/components/ui/LoadError";
import DashboardCard from "@/features/dashboard/components/DashboardCard";
import ManagerItemRow from "@/features/dashboard/components/ManagerItemRow";
import ManagerBar from "@/features/manager/components/ManagerBar";
import { useIsSuggesting, useManagerStatus } from "@/features/manager/hooks/useManagerStatus";
import { suggestionsRun } from "@/features/manager/lib/managerStatus";
import {
  ACTION_COPY,
  itemTitle,
  managerItems,
  managerUpdatedAt,
  updatedLabel,
  type TouchedItem,
} from "@/features/dashboard/lib/managerItems";
import type { Task } from "@/lib/types";
import type { DashboardEntry, ItemKind } from "@/lib/types/dashboard";

/** How many items a list shows before "Show all". */
const MAX_LISTED = 5;

type ManagerCardProps = {
  /** undefined while loading. */
  entries: DashboardEntry[] | undefined;
  /** undefined while loading; the titles come from here. */
  tasks: Task[] | undefined;
  /** Set when the first load failed. */
  error?: { message: string; retry: () => void };
  now: Date;
  /** Show the status line, "Suggest again" and the chat (#632). Without it nothing asks the Mac. */
  showChat?: boolean;
};

/** What a screen reader hears after a click. */
function announcement(entry: DashboardEntry, title: string): string {
  if (!entry.action) return "";
  const { accepted, dismissed } = ACTION_COPY[entry.action];
  if (entry.state === "open") return `Undone: ${title}`;
  return `${entry.state === "accepted" ? accepted : dismissed}: ${title}`;
}

/**
 * Dashboard widget "Manager" (#427), a full-width row: what waits for the owner's decision on
 * the left, what the Manager Agent suggests on the right, stacked below md. Every click acts
 * with the owner's own session; the agent itself can't accept anything. Only mounted for the
 * owner (the server page decides). The last row (#632) stays when the lists can't be loaded, and the
 * lists stay when the Mac is offline.
 */
export default function ManagerCard({
  entries,
  tasks,
  error,
  now,
  showChat = false,
}: ManagerCardProps) {
  const [touched, setTouched] = useState<TouchedItem[]>([]);
  const [message, setMessage] = useState("");
  const taskById = useMemo(() => new Map(tasks?.map((task) => [task.id, task])), [tasks]);
  const lastRun = suggestionsRun(useManagerStatus(showChat).data);
  const isSuggesting = useIsSuggesting(showChat);

  const isReady = entries !== undefined && tasks !== undefined && !error;
  const waiting = managerItems(entries ?? [], "waiting", taskById, touched);
  const suggestions = managerItems(entries ?? [], "suggestion", taskById, touched);
  const updatedAt = managerUpdatedAt(entries ?? [], lastRun?.ok ? lastRun.finishedAt : null);

  const onDecided = (entry: DashboardEntry, index: number) => {
    setTouched((items) => [
      ...items.filter((item) => item.entry.id !== entry.id),
      { entry, index },
    ]);
    setMessage(announcement(entry, itemTitle(entry, taskById)));
  };
  const list = (kind: ItemKind, title: string, items: DashboardEntry[], empty: string) => (
    <ManagerList
      key={kind}
      title={title}
      items={items}
      empty={empty}
      tasks={taskById}
      isRenewing={kind === "suggestion" && isSuggesting}
      onDecided={onDecided}
    />
  );

  return (
    <DashboardCard title="Manager" meta={isReady && updatedAt && updatedLabel(updatedAt, now)}>
      {error ? (
        <LoadError compact message={error.message} onRetry={error.retry} />
      ) : !isReady ? (
        <div role="status" className="min-h-40">
          <span className="sr-only">Loading the Manager&apos;s list…</span>
        </div>
      ) : waiting.length + suggestions.length === 0 ? (
        <EmptyState
          compact
          icon={Inbox}
          title="Nothing to decide."
          hint="The Manager has no questions. Enjoy the quiet."
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {list("waiting", "Waiting for you", waiting, "Nothing is waiting for you.")}
          {list("suggestion", "Suggestions", suggestions, "No suggestions right now.")}
        </div>
      )}
      <p role="status" className="sr-only">
        {message}
      </p>
      {showChat && <ManagerBar now={now} />}
    </DashboardCard>
  );
}

type ManagerListProps = {
  title: string;
  items: DashboardEntry[];
  empty: string;
  tasks: ReadonlyMap<string, Task>;
  /** A new list is being made: this one pulses until it is there. */
  isRenewing: boolean;
  onDecided: (entry: DashboardEntry, index: number) => void;
};

function ManagerList({ title, items, empty, tasks, isRenewing, onDecided }: ManagerListProps) {
  const headingId = useId();
  const [showAll, setShowAll] = useState(false);
  const open = items.filter((item) => item.state === "open").length;

  return (
    <section
      aria-labelledby={headingId}
      className={`@container min-w-0 ${isRenewing ? "motion-safe:animate-soft-pulse" : ""}`}
    >
      <h3 id={headingId} className="flex items-baseline gap-2 text-heading font-medium">
        {title}
        {open > 0 && <span className="font-mono text-meta text-muted">{open}</span>}
      </h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {(showAll ? items : items.slice(0, MAX_LISTED)).map((entry, index) => (
            <ManagerItemRow
              key={entry.id}
              entry={entry}
              title={itemTitle(entry, tasks)}
              hasTask={entry.taskId !== null && tasks.has(entry.taskId)}
              onDecided={(decided) => onDecided(decided, index)}
            />
          ))}
        </ul>
      )}
      {items.length > MAX_LISTED && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
          className="btn mt-2 min-h-11 btn-ghost btn-sm text-muted md:min-h-8"
        >
          {showAll ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </section>
  );
}
