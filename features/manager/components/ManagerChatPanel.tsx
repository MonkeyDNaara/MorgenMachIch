"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MessageCircle, SendHorizontal, X } from "lucide-react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import ManagerMessage from "@/features/manager/components/ManagerMessage";
import type { ManagerChatState } from "@/features/manager/hooks/useManagerChat";
import { FAILURE_COPY, isTouchScreen, QUICK_MESSAGES } from "@/features/manager/lib/managerChat";
import { messageOf } from "@/lib/api/client";
import { FIELD_FOCUS } from "@/lib/styles/fieldFocus";
import { MANAGER_TEXT_MAX, type ManagerRun } from "@/lib/types/manager";

const QUICK_BTN = "btn btn-sm min-h-11 md:min-h-8 aria-disabled:opacity-50";

type ManagerChatPanelProps = {
  chat: ManagerChatState;
  draft: string;
  setDraft: (text: string) => void;
  onClose: () => void;
};

/** What a screen reader hears when a run starts or ends. */
function announcement(running: ManagerRun | undefined, ended: ManagerRun | undefined): string {
  if (running) return "The Manager is working.";
  if (ended?.status === "answered") return "The Manager has answered.";
  return ended?.status === "failed" ? FAILURE_COPY[ended.reason] : "";
}

/** The content of the chat drawer (#632), mounted only while it is open. */
export default function ManagerChatPanel({
  chat,
  draft,
  setDraft,
  onClose,
}: ManagerChatPanelProps) {
  const { runs, running, ended, isLoading, problem, reload, send, cancel, reset } = chat;
  const [askReset, setAskReset] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const isBusy = running !== undefined || send.isPending;
  const canReset = !isBusy && runs !== undefined && runs.length > 0;

  // The newest message at the top of the view, so a long answer is read from its beginning.
  const last = runs?.at(-1);
  useEffect(() => {
    // A frame later: on opening, the dialog is shown only after this effect.
    const frame = requestAnimationFrame(() => {
      const box = log.current;
      const message = box?.querySelector<HTMLElement>(":scope > ol > li:last-child");
      if (box && message) box.scrollTop = message.offsetTop;
    });
    return () => cancelAnimationFrame(frame);
  }, [last?.id, last?.status]);

  // "Cancel" and "Try again" disappear by themselves; the focus must not leave the drawer with them.
  const runningId = running?.id;
  useEffect(() => {
    if (document.activeElement === document.body) log.current?.focus({ preventScroll: true });
  }, [runningId, problem]);

  const submit = (text: string) => {
    const message = text.trim();
    if (!message || isBusy) return;
    send.mutate(message);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(draft);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    // On a touch keyboard there is no Shift+Enter, so Enter stays a new line there.
    if (isTouchScreen()) return;
    event.preventDefault();
    submit(draft);
  };
  const onCancel = (id: string) => {
    if (cancel.isPending) return;
    cancel.mutate(id);
    // The button disappears with the run.
    (isTouchScreen() ? log : field).current?.focus();
  };

  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight">Manager</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex size-11 cursor-pointer items-center justify-center rounded-xl bg-base-300 text-muted shadow-raised-sm outline-none! transition-colors hover:text-base-content focus-visible:shadow-focus md:size-9"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      <div
        ref={log}
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        className="relative -mx-2 min-h-0 flex-1 overflow-y-auto rounded-field px-2 outline-none focus-visible:shadow-focus"
      >
        {isLoading && <p className="text-sm text-subtle">Loading the conversation…</p>}
        {runs?.length === 0 && (
          <EmptyState
            icon={MessageCircle}
            title="Ask the Manager."
            hint="It knows your plans and tasks and can add new ones. Completing a task stays your click in the app."
          />
        )}
        {runs && runs.length > 0 && (
          <ol className="flex flex-col gap-6">
            {runs.map((run) => (
              <ManagerMessage
                key={run.id}
                run={run}
                isCancelling={cancel.isPending}
                onCancel={() => onCancel(run.id)}
              />
            ))}
          </ol>
        )}
      </div>
      <p role="status" className="sr-only">
        {announcement(running, ended)}
      </p>

      <div className="flex flex-col gap-3">
        {send.isPending && <p className="text-sm text-subtle">Sending…</p>}
        {problem && (
          <div role="alert" className="flex items-center justify-between gap-3 text-sm text-error">
            <p>{problem}</p>
            {reload && (
              <button
                type="button"
                onClick={reload}
                className="btn min-h-11 btn-outline btn-sm md:min-h-8"
              >
                Try again
              </button>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {QUICK_MESSAGES.map(({ label, text }) => (
            <button
              key={label}
              type="button"
              aria-disabled={isBusy}
              onClick={() => submit(text)}
              className={QUICK_BTN}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-disabled={!canReset}
            onClick={() => canReset && setAskReset(true)}
            className={`${QUICK_BTN} btn-ghost px-2 text-muted`}
          >
            New conversation
          </button>
        </div>
        <form onSubmit={onSubmit} data-autofocus className="flex items-end gap-2">
          <textarea
            ref={field}
            aria-label="Message to the Manager"
            placeholder="Ask or add a task…"
            rows={2}
            maxLength={MANAGER_TEXT_MAX}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            // 16 px on a phone, or iOS zooms in.
            className={`textarea min-h-0 flex-1 resize-none text-base md:text-sm ${FIELD_FOCUS}`}
          />
          <button
            type="submit"
            aria-label="Send"
            aria-disabled={isBusy || draft.trim() === ""}
            className="btn btn-square size-11 btn-primary aria-disabled:opacity-50"
          >
            <SendHorizontal size={16} aria-hidden />
          </button>
        </form>
      </div>

      <ConfirmDialog
        open={askReset}
        title="Start a new conversation?"
        text="The Manager forgets this one, and its messages are deleted."
        confirm={{ label: "Start new", busy: "Deleting…" }}
        onConfirm={async () => {
          await reset();
          setAskReset(false);
        }}
        errorText={(cause) => messageOf(cause, "Couldn't start a new conversation. Try again.")}
        onClose={() => setAskReset(false)}
      />
    </>
  );
}
