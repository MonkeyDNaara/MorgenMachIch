import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { API_KEY_PATTERN, API_KEY_PREFIX_LENGTH } from "@/lib/types/apiKeys";

/**
 * The key itself (#315), pure: generating, hashing and reading it from the `Authorization`
 * header. A key is 32 random bytes, so a plain SHA-256 is enough to store it (no slow hash
 * needed against guessing; decision 13).
 */

export type GeneratedKey = { secret: string; prefix: string; hash: string };

export function generateApiKey(): GeneratedKey {
  const secret = `mmi_${randomBytes(32).toString("base64url")}`;
  return { secret, prefix: secret.slice(0, API_KEY_PREFIX_LENGTH), hash: hashApiKey(secret) };
}

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/**
 * What the `Authorization` header says: no header → `"none"` (the session decides);
 * `Bearer mmi_…` in the right shape → the key; anything else → `"invalid"` (401, no
 * fallback to the session, so a broken key never silently runs as the signed-in user).
 */
export function readBearer(header: string | null): "none" | "invalid" | { secret: string } {
  if (header === null) return "none";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match || !API_KEY_PATTERN.test(match[1])) return "invalid";
  return { secret: match[1] };
}
