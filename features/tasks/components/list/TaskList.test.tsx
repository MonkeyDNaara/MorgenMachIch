// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import TaskList from "@/features/tasks/components/list/TaskList";
import { createQueryClient } from "@/lib/api/queries";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { makeTask } from "@/lib/test/factories";
import { createFakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TaskList on the API (#550)", () => {
  it("loads the tasks from the server", async () => {
    const api = createFakeApi({ tasks: [makeTask({ title: "Call mom" })] });
    vi.stubGlobal("fetch", api.fetch);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <TaskList />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Call mom")).toBeTruthy();
  });

  it("shows why a failed first load failed, and Try again loads it", async () => {
    const api = createFakeApi({ tasks: [makeTask({ title: "Call mom" })] });
    api.failNext(
      "GET",
      { status: 401, code: "unauthorized", message: "Sign in to continue." },
      "/api/v1/tasks",
    );
    vi.stubGlobal("fetch", api.fetch);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <TaskList />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("Sign in to continue.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Call mom")).toBeTruthy();
  });
});
