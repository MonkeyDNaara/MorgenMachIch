import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { API_KEY_PATTERN } from "@/lib/types/apiKeys";
import { hashApiKey } from "@/server/auth/apiKey";
import { apiKeys } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { apiKeyServices, authenticateApiKey } from "@/server/services/apiKeys";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/services/errors";
import { createTestDb, createTestUser } from "@/server/test/db";

let db: Database;
let close: () => Promise<void>;
let meId: string;
let me: ReturnType<typeof apiKeyServices>;
let other: ReturnType<typeof apiKeyServices>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  meId = await createTestUser(db, "Me");
  me = apiKeyServices({ db, userId: meId, source: "ui" });
  other = apiKeyServices({ db, userId: await createTestUser(db, "Other"), source: "ui" });
});

const NOW = new Date("2026-12-10T08:00:00Z");
const body = (overrides: Record<string, unknown> = {}) => ({
  name: "Improvement Agent",
  scopes: ["read"],
  source: "claude",
  ...overrides,
});
const asOwner = () => ({ ownerId: meId, now: NOW });

describe("create and list (#315)", () => {
  it("creates a key, shows the secret once and stores only its hash", async () => {
    const { key, secret } = await me.createApiKey(body(), asOwner());
    expect(secret).toMatch(API_KEY_PATTERN);
    expect(key).toMatchObject({
      name: "Improvement Agent",
      prefix: secret.slice(0, 12),
      scopes: ["read"],
      source: "claude",
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: "2027-12-10T08:00:00.000Z", // one year by default
    });
    const [row] = await db.select().from(apiKeys);
    expect(row.keyHash).toBe(hashApiKey(secret));
    expect(JSON.stringify(row)).not.toContain(secret);
    const listed = await me.listApiKeys();
    expect(listed).toEqual([key]);
    expect(JSON.stringify(listed)).not.toContain(secret);
    expect(await other.listApiKeys()).toEqual([]);
  });

  it("expires after 90 days or never, as chosen", async () => {
    const short = await me.createApiKey(body({ name: "A", expiresInDays: 90 }), asOwner());
    const never = await me.createApiKey(body({ name: "B", expiresInDays: null }), asOwner());
    expect(short.key.expiresAt).toBe("2027-03-10T08:00:00.000Z");
    expect(never.key.expiresAt).toBeNull();
  });

  it("grants health scopes only to the owner", async () => {
    await expect(
      me.createApiKey(body({ scopes: ["health:read"] }), { ownerId: null, now: NOW }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      other.createApiKey(body({ scopes: ["read", "health:write"] }), asOwner()),
    ).rejects.toThrow(ForbiddenError);
    const { key } = await me.createApiKey(body({ scopes: ["health:read"] }), asOwner());
    expect(key.scopes).toEqual(["health:read"]);
  });

  it("grants the dashboard scope only to the owner (#673)", async () => {
    const scopes = ["read", "dashboard:write"];
    await expect(me.createApiKey(body({ scopes }), { ownerId: null, now: NOW })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(other.createApiKey(body({ scopes }), asOwner())).rejects.toThrow(ForbiddenError);
    expect(await other.listApiKeys()).toEqual([]);
    const { key } = await me.createApiKey(body({ scopes }), asOwner());
    expect(key.scopes).toEqual(scopes);
  });

  it("refuses a taken name (any case) and an 11th active key with 409", async () => {
    await me.createApiKey(body(), asOwner());
    await expect(me.createApiKey(body({ name: " improvement AGENT " }), asOwner())).rejects.toThrow(
      ConflictError,
    );
    for (let i = 2; i <= 10; i++) await me.createApiKey(body({ name: `Key ${i}` }), asOwner());
    await expect(me.createApiKey(body({ name: "Key 11" }), asOwner())).rejects.toThrow(
      ConflictError,
    );
  });

  it("frees the name and a slot when a key is revoked or expired", async () => {
    const first = await me.createApiKey(body({ expiresInDays: 90 }), asOwner());
    await me.revokeApiKey(first.key.id, NOW);
    await me.createApiKey(body(), asOwner()); // same name again
    const later = new Date(NOW.getTime() + 400 * 86_400_000);
    await me.createApiKey(body(), { ownerId: meId, now: later }); // the other one expired
  });

  it("validates the body: name, scopes, source, expiry, no extra fields", async () => {
    for (const bad of [
      body({ name: " " }),
      body({ name: "x".repeat(61) }),
      body({ scopes: [] }),
      body({ scopes: ["read", "read"] }),
      body({ scopes: ["admin"] }),
      body({ source: "ui" }),
      body({ expiresInDays: 30 }),
      body({ userId: meId }),
    ]) {
      await expect(me.createApiKey(bad, asOwner())).rejects.toThrow(ValidationError);
    }
  });
});

describe("revoke (#315)", () => {
  it("revokes at once, idempotently, and hides the key from the list", async () => {
    const { key, secret } = await me.createApiKey(body(), asOwner());
    expect(await authenticateApiKey(db, secret, NOW)).not.toBeNull();
    const revoked = await me.revokeApiKey(key.id, NOW);
    expect(revoked.revokedAt).toBe(NOW.toISOString());
    expect(await me.revokeApiKey(key.id, new Date())).toEqual(revoked);
    expect(await authenticateApiKey(db, secret, NOW)).toBeNull();
    expect(await me.listApiKeys()).toEqual([]);
  });

  it("another user's key or a made-up id is not found", async () => {
    const { key } = await me.createApiKey(body(), asOwner());
    await expect(other.revokeApiKey(key.id)).rejects.toThrow(NotFoundError);
    await expect(me.revokeApiKey("not-a-uuid")).rejects.toThrow(NotFoundError);
    expect(await me.listApiKeys()).toHaveLength(1);
  });
});

describe("authenticate (#315)", () => {
  it("returns the key's user, scopes and source; unknown and expired keys are null", async () => {
    const { key, secret } = await me.createApiKey(
      body({ scopes: ["read", "write"], source: "n8n", expiresInDays: 90 }),
      asOwner(),
    );
    expect(await authenticateApiKey(db, secret, NOW)).toEqual({
      keyId: key.id,
      name: "Improvement Agent",
      userId: meId,
      scopes: ["read", "write"],
      source: "n8n",
    });
    expect(await authenticateApiKey(db, `mmi_${"z".repeat(43)}`, NOW)).toBeNull();
    const expired = new Date(NOW.getTime() + 91 * 86_400_000);
    expect(await authenticateApiKey(db, secret, expired)).toBeNull();
  });

  it("writes last_used_at at most once a minute", async () => {
    const { secret } = await me.createApiKey(body(), asOwner());
    const lastUsed = async () => (await me.listApiKeys())[0].lastUsedAt;
    await authenticateApiKey(db, secret, NOW);
    expect(await lastUsed()).toBe(NOW.toISOString());
    await authenticateApiKey(db, secret, new Date(NOW.getTime() + 30_000));
    expect(await lastUsed()).toBe(NOW.toISOString());
    const later = new Date(NOW.getTime() + 61_000);
    await authenticateApiKey(db, secret, later);
    expect(await lastUsed()).toBe(later.toISOString());
  });
});
