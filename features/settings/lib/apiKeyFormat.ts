import { HEALTH_SCOPES, type ApiKey, type ApiKeyScope } from "@/lib/types/apiKeys";
import { APP_LOCALE } from "@/lib/constants/locale";

/** Labels and hints for the scopes in Settings → API keys (#524). */
export const SCOPE_INFO: Record<ApiKeyScope, { label: string; hint: string; planned?: true }> = {
  read: { label: "read", hint: "Read tasks, labels and settings" },
  write: { label: "write", hint: "Create and change tasks, labels and settings — never delete" },
  "health:read": { label: "health:read", hint: "Read trainings and exercises" },
  "health:write": { label: "health:write", hint: "No endpoints yet", planned: true },
  "dashboard:write": { label: "dashboard:write", hint: "No endpoints yet", planned: true },
};

/** The scopes the create dialog offers: health scopes only to the owner (decision of #524). */
export function offeredScopes(isOwner: boolean): ApiKeyScope[] {
  const all = Object.keys(SCOPE_INFO) as ApiKeyScope[];
  return isOwner ? all : all.filter((scope) => !HEALTH_SCOPES.includes(scope));
}

export const SOURCE_LABEL = { n8n: "n8n", claude: "Claude" } as const;

/**
 * The macOS command that stores the key; `-w` last makes it ask for the key at the prompt
 * (twice), `-U` replaces an existing entry, so a new key needs no delete first (#513).
 */
export const KEYCHAIN_COMMAND =
  'security add-generic-password -U -a "$USER" -s morgenmachich-api-key -w';

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(APP_LOCALE, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "never" or the day of the last use. */
export function lastUsedText(key: ApiKey): string {
  return key.lastUsedAt ? `last used ${day(key.lastUsedAt)}` : "never used";
}

/** "no expiry", "expires 10 Dec 2027" or "expired 10 Dec 2027". */
export function expiryText(key: ApiKey, now: Date = new Date()): string {
  if (!key.expiresAt) return "no expiry";
  return new Date(key.expiresAt) <= now
    ? `expired ${day(key.expiresAt)}`
    : `expires ${day(key.expiresAt)}`;
}

export function isExpired(key: ApiKey, now: Date = new Date()): boolean {
  return key.expiresAt !== null && new Date(key.expiresAt) <= now;
}
