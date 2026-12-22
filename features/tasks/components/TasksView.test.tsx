// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { queryKeys } from "@/lib/api/queries";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import TasksView from "@/features/tasks/components/TasksView";

vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TasksView load errors (#564)", () => {
  it("shows a series error while the tasks are still loading", async () => {
    const api = createFakeApi();
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in." }, "/series");
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
      path === "/api/v1/tasks" ? new Promise(() => {}) : api.fetch(path, init),
    );
    const { client, Wrapper } = apiWrapper(api);
    client.removeQueries({ queryKey: queryKeys.series });
    client.removeQueries({ queryKey: queryKeys.tasks });
    render(<TasksView />, { wrapper: Wrapper });
    expect(await screen.findByText("Sign in.")).toBeTruthy();
  });
});
