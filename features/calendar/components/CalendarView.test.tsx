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
});
