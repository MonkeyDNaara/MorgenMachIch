import { describe, expect, it } from "vitest";
import { dashboardSource, managerSource } from "@/server/api/dashboardSource";
import { ForbiddenError } from "@/server/services/errors";

const key = (name: string) => ({
  kind: "key" as const,
  keyId: "key-1",
  name,
  scopes: ["dashboard:write" as const],
});

describe("dashboardSource (#426)", () => {
  it("takes the agent from the key's name", () => {
    for (const [name, source] of [
      ["manager-agent", "manager"],
      ["Manager Agent", "manager"],
      ["manager", "manager"],
      ["work-agent", "work"],
      [" Improvement_Agent ", "improvement"],
    ]) {
      expect(dashboardSource(key(name)), name).toBe(source);
    }
    expect(dashboardSource({ kind: "session" })).toBe("ui");
  });

  it("refuses every other name, also one that claims to be the app", () => {
    for (const name of [
      "n8n",
      "ui",
      "agent",
      "my-manager-agent",
      "manager-agent-2",
      "constructor",
    ]) {
      expect(() => dashboardSource(key(name)), name).toThrow(ForbiddenError);
    }
  });

  it("lets only the manager and the session write the Manager's lists", () => {
    expect(managerSource(key("manager-agent"))).toBe("manager");
    expect(managerSource({ kind: "session" })).toBe("ui");
    expect(() => managerSource(key("work-agent"))).toThrow(ForbiddenError);
  });
});
