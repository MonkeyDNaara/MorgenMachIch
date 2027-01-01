"use client";

import { useEffect, useState } from "react";
import Markdown from "@/components/ui/Markdown";
import { FAILURE_COPY, formatSeconds, secondsSince } from "@/features/manager/lib/managerChat";
import type { ManagerRun } from "@/lib/types/manager";

type ManagerMessageProps = {
  run: ManagerRun;
  isCancelling: boolean;
  onCancel: () => void;
};

/** One message of the owner and what became of it (#632). Both texts are shown as text, never as HTML. */
export default function ManagerMessage({ run, isCancelling, onCancel }: ManagerMessageProps) {
  return (
    <li className="flex flex-col gap-3">
      <p className="ml-8 self-end surface-raised px-3 py-2 text-sm break-words whitespace-pre-wrap">
        <span className="sr-only">You: </span>
        {run.text}
      </p>
      {run.status === "answered" && <Markdown text={run.answer} className="text-sm" />}
      {run.status === "failed" && (
        <p className={`text-sm ${run.reason === "cancelled" ? "text-muted" : "text-error"}`}>
          {FAILURE_COPY[run.reason]}
        </p>
      )}
      {run.status === "running" && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Working… <Seconds since={run.startedAt} />
          </p>
          <button
            type="button"
            aria-disabled={isCancelling}
            onClick={onCancel}
            className="btn min-h-11 btn-ghost btn-sm md:min-h-8"
          >
            {isCancelling ? "Cancelling…" : "Cancel"}
          </button>
        </div>
      )}
    </li>
  );
}

function Seconds({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="font-mono text-meta">{formatSeconds(secondsSince(since, now))}</span>;
}
