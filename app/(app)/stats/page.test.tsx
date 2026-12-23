import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ owner: false }));
vi.mock("@/server/auth/isOwner", () => ({ isOwner: async () => state.owner }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
}));
vi.mock("@/features/stats/components/TrainingStatsView", () => ({ default: () => null }));

const { default: StatsPage } = await import("@/app/(app)/stats/page");
const { default: TrainingStatsPage } = await import("@/app/(app)/stats/training/page");

describe("stats pages (#574)", () => {
  it("the old address leads to the task stats", () => {
    expect(() => StatsPage()).toThrow("NEXT_REDIRECT /stats/tasks");
  });

  it("training stats are the not-found page for anyone but the owner", async () => {
    state.owner = false;
    await expect(TrainingStatsPage()).rejects.toThrow("NEXT_NOT_FOUND");
    state.owner = true;
    await expect(TrainingStatsPage()).resolves.toBeTruthy();
  });
});
