import type { ManagerConversation, ManagerFailure, ManagerRun } from "@/lib/types/manager";

/** Pure logic of the Manager chat (#632). */

/** What the chat says when a run has no answer. */
export const FAILURE_COPY: Record<ManagerFailure, string> = {
  cancelled: "You cancelled this message.",
  interrupted: "This was interrupted, maybe because the Mac restarted. Send it again.",
  timeout: "This took too long and was stopped.",
  blocked: "This was stopped because it needed something the Manager isn't allowed to do.",
  sign_in: "The Manager's sign-in on the Mac has expired. Sign in to Claude there again.",
  error: "Something went wrong on the Mac. Try again.",
};

/** One click sends `text`. German, because the Manager's own rules listen for these words. */
export const QUICK_MESSAGES = [
  { label: "What's due?", text: "Was steht an?" },
  { label: "Next step?", text: "Was ist der nächste Schritt?" },
];

/** On a touch screen, where focusing a text field opens the keyboard. */
export const isTouchScreen = (): boolean =>
  window.matchMedia?.("(pointer: coarse)").matches ?? false;

export const secondsSince = (iso: string, now: number): number =>
  Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));

/** "12 s", from a minute on "3:05 min". */
export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} min`;
}

/** How long to wait before asking for the answer again: a run may take 15 minutes. */
export function pollDelay(seconds: number): number {
  if (seconds < 30) return 2_000;
  return seconds < 120 ? 4_000 : 10_000;
}

/** Adds a run that was just sent, unless a reload was faster and already knows it. */
export function withRun(
  conversation: ManagerConversation | undefined,
  run: ManagerRun,
): ManagerConversation {
  const runs = conversation?.runs ?? [];
  return runs.some(({ id }) => id === run.id) ? { runs } : { runs: [...runs, run] };
}

/** Puts the result of a run into the conversation; a late "running" never reopens an ended one. */
export function withResult(
  conversation: ManagerConversation | undefined,
  result: ManagerRun,
): ManagerConversation | undefined {
  if (!conversation || result.status === "running") return conversation;
  return { runs: conversation.runs.map((run) => (run.id === result.id ? result : run)) };
}
