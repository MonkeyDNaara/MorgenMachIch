import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import {
  API_KEY_ACTIVE_MAX,
  ApiKeyCreateBodySchema,
  ApiKeyScopeSchema,
  ApiKeySourceSchema,
  OWNER_SCOPES,
  type ApiKey,
  type ApiKeyCreated,
  type ApiKeyScope,
  type ApiKeySource,
} from "@/lib/types/apiKeys";
import { generateApiKey, hashApiKey } from "@/server/auth/apiKey";
import { apiKeys } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import type { ServiceContext } from "@/server/services/context";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/services/errors";
import { isUuid, lockUserScope } from "@/server/services/shared";
import { loggableError } from "@/server/db/loggableError";

const DAY_MS = 86_400_000;
/** `last_used_at` is written at most this often per key (decision 13). */
export const LAST_USED_EVERY_MS = 60_000;

type Row = typeof apiKeys.$inferSelect;

/**
 * Scopes as stored — checked, so a bad row fails loudly (500) instead of granting something.
 * A plain Error on purpose: a ZodError here would turn into a misleading 422.
 */
function scopesOf(row: Row): ApiKeyScope[] {
  const parsed = ApiKeyScopeSchema.array().safeParse(row.scopes);
  if (!parsed.success) throw new Error(`API key ${row.id} has invalid scopes`);
  return parsed.data;
}

function rowToApiKey(row: Row): ApiKey {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: scopesOf(row),
    source: ApiKeySourceSchema.parse(row.source),
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

/** Not revoked and not expired at `now`. */
const activeAt = (now: Date) =>
  and(isNull(apiKeys.revokedAt), or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now)));

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Managing the user's API keys (#315). Only reachable with a session: the routes are
 * session-only, so a key can never create, list or revoke keys (decision 5).
 */
export function apiKeyServices(ctx: ServiceContext) {
  const { db, userId } = ctx;
  const own = eq(apiKeys.userId, userId);

  /** Keys that are not revoked, newest first; expired ones stay visible. */
  async function listApiKeys(): Promise<ApiKey[]> {
    const rows = await db
      .select()
      .from(apiKeys)
      .where(and(own, isNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id));
    return rows.map(rowToApiKey);
  }

  /**
   * A new key; its secret is in the answer this once. `OWNER_SCOPES` only for the owner
   * (decision 3, #673), at most 10 active keys and a name unique among them (409).
   */
  async function createApiKey(
    input: unknown,
    { ownerId, now = new Date() }: { ownerId: string | null; now?: Date },
  ): Promise<ApiKeyCreated> {
    const parsed = ApiKeyCreateBodySchema.safeParse(input);
    if (!parsed.success) throw new ValidationError("apiKey", parsed.error);
    const { name, scopes, source, expiresInDays } = parsed.data;
    if (scopes.some((scope) => OWNER_SCOPES.includes(scope)) && userId !== ownerId) {
      throw new ForbiddenError("Only the owner may grant this scope.");
    }

    return db.transaction(async (tx) => {
      await lockUserScope(tx, "api_keys", userId);
      const active = await tx
        .select({ name: apiKeys.name })
        .from(apiKeys)
        .where(and(own, activeAt(now)));
      if (active.length >= API_KEY_ACTIVE_MAX) {
        throw new ConflictError(
          `You already have ${API_KEY_ACTIVE_MAX} active keys. Revoke one first.`,
        );
      }
      if (active.some((key) => sameName(key.name, name))) {
        throw new ConflictError("An active key already has this name.");
      }
      const key = generateApiKey();
      const [row] = await tx
        .insert(apiKeys)
        .values({
          id: randomUUID(),
          userId,
          name,
          prefix: key.prefix,
          keyHash: key.hash,
          scopes,
          source,
          createdAt: now,
          expiresAt:
            expiresInDays === null ? null : new Date(now.getTime() + expiresInDays * DAY_MS),
        })
        .returning();
      return { key: rowToApiKey(row), secret: key.secret };
    });
  }

  /** Revokes a key at once; revoking it again returns it unchanged. */
  async function revokeApiKey(id: string, now: Date = new Date()): Promise<ApiKey> {
    if (!isUuid(id)) throw new NotFoundError("apiKey", id);
    const [revoked] = await db
      .update(apiKeys)
      .set({ revokedAt: now })
      .where(and(own, eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .returning();
    if (revoked) return rowToApiKey(revoked);
    const [existing] = await db
      .select()
      .from(apiKeys)
      .where(and(own, eq(apiKeys.id, id)));
    if (!existing) throw new NotFoundError("apiKey", id);
    return rowToApiKey(existing);
  }

  return { listApiKeys, createApiKey, revokeApiKey };
}

/** Who a valid key belongs to and what it may do. */
export type KeyIdentity = {
  keyId: string;
  name: string;
  userId: string;
  scopes: ApiKeyScope[];
  source: ApiKeySource;
};

/**
 * The key behind a secret, or null when it is unknown, revoked or expired (401). Looked up
 * on every request, so a revoked key stops at once (decision 13); `last_used_at` is
 * written at most once a minute.
 */
export async function authenticateApiKey(
  db: Database,
  secret: string,
  now: Date = new Date(),
): Promise<KeyIdentity | null> {
  const [row] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, hashApiKey(secret)), activeAt(now)));
  if (!row) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_EVERY_MS) {
    // Best effort: a failed timestamp must not fail the request. The condition keeps two
    // parallel requests from writing it twice.
    const before = new Date(now.getTime() - LAST_USED_EVERY_MS);
    await db
      .update(apiKeys)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(apiKeys.id, row.id),
          or(isNull(apiKeys.lastUsedAt), lte(apiKeys.lastUsedAt, before)),
        ),
      )
      .catch((error: unknown) =>
        console.error("Could not update an API key's last use", loggableError(error)),
      );
  }
  return {
    keyId: row.id,
    name: row.name,
    userId: row.userId,
    scopes: scopesOf(row),
    source: ApiKeySourceSchema.parse(row.source),
  };
}
