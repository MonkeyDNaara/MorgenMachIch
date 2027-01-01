"use client";

import { useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import ManagerChat from "@/features/manager/components/ManagerChat";
import { useManagerStatus, useSuggestAgain } from "@/features/manager/hooks/useManagerStatus";
import { isTouchScreen } from "@/features/manager/lib/managerChat";
import { runSummary } from "@/features/manager/lib/managerStatus";

// 44 px touch targets on mobile, compact from md.
const BTN = "btn btn-sm min-h-11 gap-1.5 md:min-h-8";

/**
 * Last row of the Manager widget (#632): whether the Mac answers, how the scheduled runs went,
 * "Suggest again" and the way into the chat.
 */
export default function ManagerBar({ now }: { now: Date }) {
  const status = useManagerStatus();
  const suggest = useSuggestAgain();
  // Where the focus goes: the text field, but on a touch screen that would open the keyboard.
  const [chat, setChat] = useState<"field" | "dialog" | null>(null);
  const summary = status.data && !status.isError ? runSummary(status.data, now) : null;

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-line pt-3 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        <p className="flex items-center gap-2">
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${summary ? "bg-success" : status.isError ? "bg-warning" : "bg-track"}`}
          />
          <span>
            {summary ? "Online" : (status.error?.message ?? "Checking the Mac…")}
            {summary?.lastOk && ` · Last run: ${summary.lastOk}`}
          </span>
        </p>
        {summary?.failed.map((run) => (
          <p key={run} className="text-error">
            Failed: {run}
          </p>
        ))}
        <p role="status">
          {suggest.isBusy
            ? "Looking for new suggestions. This takes about a minute."
            : suggest.result}
        </p>
        {suggest.error && (
          <p role="alert" className="text-error">
            {suggest.error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {/* `aria-disabled`, not `disabled`: that would drop the focus. */}
        <button
          type="button"
          aria-disabled={suggest.isBusy}
          onClick={() => !suggest.isBusy && suggest.start()}
          className={`${BTN} min-w-34 btn-ghost text-muted aria-disabled:cursor-default aria-disabled:text-accent`}
        >
          <RefreshCw
            size={14}
            aria-hidden
            className={suggest.isBusy ? "motion-safe:animate-spin" : undefined}
          />
          {suggest.isBusy ? "Looking…" : "Suggest again"}
        </button>
        <button
          type="button"
          onClick={() => setChat(isTouchScreen() ? "dialog" : "field")}
          className={`${BTN} btn-primary`}
        >
          <MessageCircle size={14} aria-hidden />
          Open chat
        </button>
      </div>
      <ManagerChat
        open={chat !== null}
        initialFocus={chat ?? "dialog"}
        onClose={() => setChat(null)}
      />
    </div>
  );
}
