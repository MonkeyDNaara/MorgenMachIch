import type { Task } from "@/lib/types";
import type { DashboardEntry, ItemKind } from "@/lib/types/dashboard";
import { whenLabel } from "@/features/manager/lib/managerStatus";

/** Pure logic of the Manager widget (#427). */

/** An item decided (or reopened) since the page was opened, and its place in the list then. */
export type TouchedItem = { entry: DashboardEntry; index: number };

type ActionCopy = {
  accept: string;
  /** Missing where saying no makes no sense. */
  dismiss?: string;
  /** What the row says after the click. */
  accepted: string;
  dismissed: string;
};

export const ACTION_COPY: Record<NonNullable<DashboardEntry["action"]>, ActionCopy> = {
  create_task: {
    accept: "Add task",
    dismiss: "Dismiss",
    accepted: "Added to your Backlog",
    dismissed: "Dismissed for 30 days",
  },
  move_to_today: {
    accept: "Do today",
    dismiss: "Dismiss",
    accepted: "Moved to today",
    dismissed: "Dismissed for 30 days",
  },
  confirm_done: {
    accept: "Done",
    dismiss: "Not yet",
    accepted: "Task completed",
    dismissed: "Task stays open",
  },
  confirm_check: { accept: "Checked", accepted: "Checked", dismissed: "Dismissed" },
};

/** The task's own title, so a renamed task is never shown under its old name. */
export function itemTitle(entry: DashboardEntry, tasks: ReadonlyMap<string, Task>): string {
  const task = entry.taskId ? tasks.get(entry.taskId) : undefined;
  return task?.title ?? entry.title ?? "";
}

/**
 * Nothing left to decide: the item's task was deleted, or finished after the item was written.
 * The times matter right after an Undo, when the cached task still says "done".
 */
function isSettledElsewhere(entry: DashboardEntry, tasks: ReadonlyMap<string, Task>): boolean {
  if (entry.taskId === null) return false;
  const task = tasks.get(entry.taskId);
  return !task || (task.status !== "open" && task.updatedAt > entry.updatedAt);
}

/**
 * The rows of one list: what is open, and what was decided on this page in its old place, so
 * nothing jumps and Undo stays reachable. The newer of the server's and the page's version wins.
 */
export function managerItems(
  entries: readonly DashboardEntry[],
  kind: ItemKind,
  tasks: ReadonlyMap<string, Task>,
  touched: readonly TouchedItem[],
): DashboardEntry[] {
  const newest = (entry: DashboardEntry) => {
    const own = touched.find((item) => item.entry.id === entry.id)?.entry;
    return own && own.updatedAt >= entry.updatedAt ? own : entry;
  };
  const rows = entries
    .filter((entry) => entry.kind === kind)
    .map(newest)
    .filter((entry) => entry.state === "open" && !isSettledElsewhere(entry, tasks));
  const decided = touched
    .filter(({ entry }) => entry.kind === kind && entry.state !== "open")
    .filter(({ entry }) => !rows.some((row) => row.id === entry.id))
    .sort((a, b) => a.index - b.index);
  for (const { entry, index } of decided) rows.splice(index, 0, entry);
  return rows;
}

/**
 * When the Manager last wrote its lists, or null without an open item. A run gives all its items
 * the same time and an Undo gives one item its own, so a shared time beats a newer single one.
 * `runAt` is the end of the last good suggestions run (#632): it is known without items too, but
 * another run may have written later.
 */
export function managerUpdatedAt(
  entries: readonly DashboardEntry[],
  runAt: string | null = null,
): string | null {
  const counts = new Map<string, number>();
  for (const { state, updatedAt } of entries) {
    if (state === "open") counts.set(updatedAt, (counts.get(updatedAt) ?? 0) + 1);
  }
  const times = [...counts.keys()].sort();
  const shared = times.findLast((time) => counts.get(time)! > 1);
  if (runAt === null) return shared ?? times.at(-1) ?? null;
  // An Undo never changes when an item was created.
  const created = entries.filter(({ state }) => state === "open").map((entry) => entry.createdAt);
  return [runAt, ...(shared ? [shared] : []), ...created].reduce((latest, time) =>
    Date.parse(time) > Date.parse(latest) ? time : latest,
  );
}

/** "Updated 08:12", with the day when it wasn't today. */
export const updatedLabel = (iso: string, now: Date): string => `Updated ${whenLabel(iso, now)}`;
