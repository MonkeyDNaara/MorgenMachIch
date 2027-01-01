"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import { Undo2, X } from "lucide-react";
import Markdown from "@/components/ui/Markdown";
import { useTaskDrawer } from "@/features/tasks/components/drawer/TaskDrawerProvider";
import { useDecideEntry } from "@/features/dashboard/hooks/useDashboardActions";
import { ACTION_COPY } from "@/features/dashboard/lib/managerItems";
import type { DashboardEntry, Decision } from "@/lib/types/dashboard";

// 44 px touch targets on mobile, compact from md.
const BTN = "btn btn-sm min-h-11 md:min-h-8";
// A tint instead of the solid amber: up to ten of these are on screen. Not `btn-soft`, which is
// almost black on a raised dark surface; the ink is mixed to reach 4.5:1 on the light tint.
const SOFT_PRIMARY =
  "border-transparent bg-primary/15 text-[color-mix(in_oklab,var(--color-primary)_75%,var(--color-base-content))] shadow-none hover:bg-primary/25";

const STATE_AFTER = { accept: "accepted", dismiss: "dismissed", undo: "open" } as const;

type ManagerItemRowProps = {
  entry: DashboardEntry;
  /** The task's own title where there is one, otherwise the item's. */
  title: string;
  /** Its task exists, so the title opens it. */
  hasTask: boolean;
  onDecided: (entry: DashboardEntry) => void;
};

/**
 * One item of the Manager widget (#427): what it is about, why, and the buttons to decide. The
 * row stays in place afterwards and says what happened, with Undo. In a wide enough
 * list the buttons sit on the right, so it stays short.
 */
export default function ManagerItemRow({ entry, title, hasTask, onDecided }: ManagerItemRowProps) {
  const { openTaskDrawer } = useTaskDrawer();
  const { mutate, isPending, variables } = useDecideEntry(onDecided);
  const row = useRef<HTMLLIElement>(null);
  const mainButton = useRef<HTMLButtonElement>(null);
  const shownState = useRef(entry.state);

  // The clicked button is gone after a decision; without this the keyboard focus would be too.
  useEffect(() => {
    if (shownState.current === entry.state) return;
    shownState.current = entry.state;
    const active = document.activeElement;
    if (active === document.body || row.current?.contains(active)) mainButton.current?.focus();
  }, [entry.state]);

  if (!entry.action) return null;
  const copy = ACTION_COPY[entry.action];
  // The request also counts as pending while the lists reload; Undo must not wait for that.
  const sending = isPending && entry.state !== STATE_AFTER[variables.decision];
  // `aria-disabled` while sending, not `disabled`: that would drop the focus.
  const decide = (event: MouseEvent, decision: Decision) => {
    // The second half of a double click may land on the button that replaced the first one.
    if (!sending && event.detail < 2) mutate({ id: entry.id, decision });
  };

  return (
    <li
      ref={row}
      className="flex flex-col gap-2 surface-raised p-3 @sm:grid @sm:grid-cols-[minmax(0,1fr)_auto] @sm:items-center @sm:gap-x-3 @sm:gap-y-1 @sm:py-2"
      aria-busy={sending}
    >
      <div className="min-w-0">
        {hasTask && entry.taskId ? (
          <button
            type="button"
            onClick={() => openTaskDrawer(entry.taskId!)}
            className="-my-3 cursor-pointer rounded-field py-3 text-left text-sm font-medium break-words outline-none hover:underline focus-visible:shadow-focus"
          >
            {title}
          </button>
        ) : (
          <p className="text-sm font-medium break-words">{title}</p>
        )}
        {entry.reason && entry.state === "open" && (
          <p className="mt-1 text-xs break-words text-muted">{entry.reason}</p>
        )}
      </div>

      {entry.state === "open" ? (
        <>
          {entry.body && (
            <details className="text-xs @sm:col-span-full">
              <summary className="flex min-h-11 w-fit min-w-11 cursor-pointer items-center rounded-field text-accent outline-none focus-visible:shadow-focus md:min-h-6">
                {entry.action === "create_task" ? "Notes, added to the task" : "Details"}
              </summary>
              <Markdown text={entry.body} className="mt-1 text-sm text-muted" />
            </details>
          )}
          <div className="flex flex-wrap items-center gap-2 @sm:col-start-2 @sm:row-start-1 @sm:flex-nowrap">
            <button
              ref={mainButton}
              type="button"
              aria-label={`${copy.accept}: ${title}`}
              aria-disabled={sending}
              onClick={(event) => decide(event, "accept")}
              className={`${BTN} ${SOFT_PRIMARY}`}
            >
              {copy.accept}
            </button>
            {copy.dismiss && (
              <button
                type="button"
                aria-label={`${copy.dismiss}: ${title}`}
                aria-disabled={sending}
                onClick={(event) => decide(event, "dismiss")}
                className={`${BTN} gap-1 btn-ghost text-muted`}
              >
                {entry.kind === "suggestion" && <X size={14} aria-hidden />}
                {copy.dismiss}
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 @sm:flex-nowrap">
          <p className="text-xs text-muted">
            {entry.state === "accepted" ? copy.accepted : copy.dismissed}
          </p>
          <button
            ref={mainButton}
            type="button"
            aria-label={`Undo: ${title}`}
            aria-disabled={sending}
            onClick={(event) => decide(event, "undo")}
            className={`${BTN} gap-1 btn-ghost text-accent`}
          >
            <Undo2 size={14} aria-hidden />
            Undo
          </button>
        </div>
      )}
    </li>
  );
}
