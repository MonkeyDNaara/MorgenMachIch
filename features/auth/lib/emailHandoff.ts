/**
 * Hands an email address to the next auth step inside this tab, so it never
 * appears in the URL (browser history, server logs) — #565. It lives only in
 * memory: a reload, a new tab or a link from the email starts with an empty
 * field. The address is kept per step, so one meant for the password reset
 * can't open the code step of sign-up. Call `handOffEmail` only from event
 * handlers: on the server this module is shared by all requests.
 */
export type EmailStep = "reset-password" | "confirm-email";

const pending = new Map<EmailStep, string>();

export function handOffEmail(step: EmailStep, email: string): void {
  pending.set(step, email);
}

export function peekEmail(step: EmailStep): string | null {
  return pending.get(step) ?? null;
}

export function clearEmail(step: EmailStep): void {
  pending.delete(step);
}
