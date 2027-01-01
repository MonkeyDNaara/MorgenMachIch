// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const state = vi.hoisted(() => ({
  owner: false,
  view: vi.fn<(props: object) => null>(() => null),
}));
vi.mock("@/server/auth/isOwner", () => ({ isOwner: async () => state.owner }));
vi.mock("@/features/tasks/components/NewTaskFromUrl", () => ({ default: () => null }));
vi.mock("@/features/dashboard/components/DashboardView", () => ({ default: state.view }));

const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  state.view.mockClear();
});

it.each([
  { owner: true, flag: "1", showManager: true },
  { owner: true, flag: "", showManager: false },
  { owner: false, flag: "1", showManager: false },
])(
  "the Manager widget needs the owner and the switch (#427): %o",
  async ({ owner, flag, showManager }) => {
    state.owner = owner;
    vi.stubEnv("MANAGER_WIDGET", flag);
    render(await DashboardPage());
    expect(state.view.mock.calls[0][0]).toMatchObject({ showLearn: owner, showManager });
  },
);
