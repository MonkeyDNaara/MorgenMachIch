import { describe, expect, it } from "vitest";
import { parseManagerEnv } from "@/server/env/parseManagerEnv";

const VALID = {
  MANAGER_API_URL: "https://example.ngrok-free.app/webhook/manager",
  MANAGER_API_KEY: "m".repeat(40),
};

describe("parseManagerEnv (#631)", () => {
  it("is null (feature off) when nothing is set", () => {
    expect(parseManagerEnv({})).toBeNull();
    expect(parseManagerEnv({ MANAGER_API_URL: " ", MANAGER_API_KEY: "" })).toBeNull();
  });

  it("accepts a full configuration", () => {
    expect(parseManagerEnv({ ...VALID, LEARNING_API_KEY: "k".repeat(40) })).toEqual(VALID);
  });

  it("names what is missing", () => {
    expect(() => parseManagerEnv({ MANAGER_API_URL: VALID.MANAGER_API_URL })).toThrow(
      /MANAGER_API_KEY: missing/,
    );
    expect(() => parseManagerEnv({ MANAGER_API_KEY: VALID.MANAGER_API_KEY })).toThrow(
      /MANAGER_API_URL: missing/,
    );
  });

  it("rejects bad values without echoing them", () => {
    const run = () =>
      parseManagerEnv({ MANAGER_API_URL: "http://secret-host", MANAGER_API_KEY: "tiny-secret" });
    expect(run).toThrow(/https:\/\/ URL.*at least 32 characters/);
    expect(run).not.toThrow(/secret-host|tiny-secret/);
  });

  it("refuses the learning agent's key", () => {
    const run = () => parseManagerEnv({ ...VALID, LEARNING_API_KEY: VALID.MANAGER_API_KEY });
    expect(run).toThrow(/must differ from LEARNING_API_KEY/);
    expect(run).not.toThrow(/mmmm/);
  });
});
