import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ owner: false }));
vi.mock("@/server/auth/isOwner", () => ({ isOwner: async () => state.owner }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/features/training/components/TrainingView", () => ({ default: () => null }));
vi.mock("@/features/training/components/TrainingEditorView", () => ({ default: () => null }));

const { default: TrainingPage } = await import("@/app/(app)/training/page");
const { default: NewTrainingPage } = await import("@/app/(app)/training/new/page");
const { default: EditTrainingPage } = await import("@/app/(app)/training/edit/[id]/page");

const pages = {
  "/training": () => TrainingPage(),
  "/training/new": () => NewTrainingPage(),
  "/training/edit/[id]": () => EditTrainingPage({ params: Promise.resolve({ id: "t1" }) }),
};

describe.each(Object.entries(pages))("%s page (#510, #572)", (_, page) => {
  it("is the not-found page for anyone but the owner", async () => {
    state.owner = false;
    await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("renders the view for the owner", async () => {
    state.owner = true;
    await expect(page()).resolves.toBeTruthy();
  });
});
