import { describe, expect, it } from "vitest";
import {
  expiryText,
  isExpired,
  keychainCommand,
  lastUsedText,
  offeredScopes,
} from "@/features/settings/lib/apiKeyFormat";
import type { ApiKey } from "@/lib/types/apiKeys";

// 10:00 UTC is the same calendar day from Los Angeles (02:00) to Auckland (23:00), so the
// local dates below hold in all four test time zones.
const key = (overrides: Partial<ApiKey> = {}): ApiKey => ({
  id: "8d0f6c1e-0000-4000-8000-000000000001",
  name: "Improvement Agent",
  prefix: "mmi_AbCdEfGh",
  scopes: ["health:read"],
  source: "claude",
  createdAt: "2026-12-10T10:00:00.000Z",
  lastUsedAt: null,
  expiresAt: "2027-12-10T10:00:00.000Z",
  revokedAt: null,
  ...overrides,
});

describe("apiKeyFormat (#524)", () => {
  it("offers the health and dashboard scopes only to the owner (#673)", () => {
    expect(offeredScopes(true)).toEqual([
      "read",
      "write",
      "health:read",
      "health:write",
      "dashboard:write",
    ]);
    expect(offeredScopes(false)).toEqual(["read", "write"]);
  });

  it("says never used, or the day of the last use", () => {
    expect(lastUsedText(key())).toBe("never used");
    expect(lastUsedText(key({ lastUsedAt: "2026-12-11T10:00:00.000Z" }))).toBe(
      "last used 11 Dec 2026",
    );
  });

  it("tells expiring, expired and endless keys apart, dead exactly at expiry", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    expect(expiryText(key({ expiresAt: null }), now)).toBe("no expiry");
    expect(expiryText(key(), now)).toBe("expires 10 Dec 2027");
    const at = key({ expiresAt: now.toISOString() });
    expect(isExpired(at, now)).toBe(true);
    expect(expiryText(at, now)).toBe("expired 10 Dec 2026");
    expect(isExpired(key(), now)).toBe(false);
  });

  it("stores the key with a command that replaces an older entry and asks for the key (#513)", () => {
    // `-w` last: the key is typed at the prompt, never part of the command line.
    expect(keychainCommand("work-agent")).toBe(
      'security add-generic-password -U -a "$USER" -s morgenmachich-work-agent -w',
    );
  });

  it.each([
    ["training sync", "morgenmachich-training-sync"],
    ["  Work -- Agent!  ", "morgenmachich-work-agent"],
    ['Büro "$(whoami)"; ls', "morgenmachich-buro-whoami-ls"],
    ["`id`\n&& rm -rf ~", "morgenmachich-id-rm-rf"],
    ["🔑", "morgenmachich-api-key"],
  ])(
    "stores the key %j in its own entry, without shell syntax from the name (#623)",
    (name, entry) => {
      expect(keychainCommand(name)).toBe(
        `security add-generic-password -U -a "$USER" -s ${entry} -w`,
      );
    },
  );
});
