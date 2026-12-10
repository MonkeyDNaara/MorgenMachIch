import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ owner: false }));
vi.mock("@/server/auth/isOwner", () => ({ isOwner: async () => state.owner }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/features/training/components/TrainingView", () => ({ default: () => null }));

const { default: TrainingPage } = await import("@/app/(app)/training/page");

describe("/training page (#510)", () => {
  it("is the not-found page for anyone but the owner", async () => {
    state.owner = false;
    await expect(TrainingPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("renders the view for the owner", async () => {
    state.owner = true;
    await expect(TrainingPage()).resolves.toBeTruthy();
  });
});
