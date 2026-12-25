import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ order: [] as string[], ownerId: null as string | null }));

vi.mock("next/server", () => ({
  connection: async () => {
    state.order.push("connection");
  },
}));
vi.mock("@/server/env", () => ({
  getLearningEnv: () => {
    state.order.push("env");
    return state.ownerId === null ? null : { LEARNING_OWNER_ID: state.ownerId };
  },
}));
vi.mock("@/server/auth/session", () => ({
  requireUser: async () => ({ ok: true, userId: "me", source: "ui" }),
}));

const { isOwner } = await import("@/server/auth/isOwner");

beforeEach(() => {
  state.order = [];
});

describe("isOwner (#597)", () => {
  it("waits for the request before it reads the owner id, also without one", async () => {
    state.ownerId = null;
    expect(await isOwner()).toBe(false);
    expect(state.order).toEqual(["connection", "env"]);
  });

  it("is true for the owner only", async () => {
    state.ownerId = "me";
    expect(await isOwner()).toBe(true);
    state.ownerId = "someone";
    expect(await isOwner()).toBe(false);
  });
});
