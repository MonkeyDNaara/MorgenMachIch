// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { queryKeys } from "@/lib/api/queries";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import CalendarView from "@/features/calendar/components/CalendarView";

vi.mock("@/hooks/useMediaQuery", () => ({
  MD_UP: "md",
  LG_UP: "lg",
  REDUCED_MOTION: "reduced",
  useMediaQuery: () => false,
}));
vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CalendarView on the API (#551)", () => {
  it("shows why the series could not load and loads them on Try again", async () => {
    const api = createFakeApi({ tasks: [makeTask({ title: "Call mom" })] });
    vi.stubGlobal("fetch", api.fetch);
    const { client, Wrapper } = apiWrapper(api);
    client.removeQueries({ queryKey: queryKeys.series });
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in first." });
    render(<CalendarView />, { wrapper: Wrapper });

    expect(await screen.findByText("Sign in first.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Sign in first.")).toBeNull());
    expect(api.calls.filter((c) => c.path === "/api/v1/series")).toHaveLength(2);
  });

  it("shows a series error while the tasks are still loading (#564)", async () => {
    const api = createFakeApi();
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in." }, "/series");
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
      path === "/api/v1/tasks" ? new Promise(() => {}) : api.fetch(path, init),
    );
    const { client, Wrapper } = apiWrapper(api);
    client.removeQueries({ queryKey: queryKeys.series });
    client.removeQueries({ queryKey: queryKeys.tasks });
    render(<CalendarView />, { wrapper: Wrapper });
    expect(await screen.findByText("Sign in.")).toBeTruthy();
  });

  it("loads both lists again on one Try again when both failed (#564)", async () => {
    const api = createFakeApi();
    const signIn = { status: 401, code: "unauthorized", message: "Sign in." };
    api.failNext("GET", signIn, "/series");
    api.failNext("GET", signIn, "/tasks");
    vi.stubGlobal("fetch", api.fetch);
    const { client, Wrapper } = apiWrapper(api);
    client.removeQueries({ queryKey: queryKeys.series });
    client.removeQueries({ queryKey: queryKeys.tasks });
    render(<CalendarView />, { wrapper: Wrapper });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(client.getQueryData(queryKeys.series)).toEqual([]));
    expect(client.getQueryData(queryKeys.tasks)).toEqual([]);
    expect(screen.queryByText("Sign in.")).toBeNull();
  });
});
