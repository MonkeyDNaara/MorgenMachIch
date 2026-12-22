// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import StatsView from "@/features/stats/components/StatsView";
import StreakBadge from "@/features/stats/components/StreakBadge";
import { queryKeys } from "@/lib/api/queries";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import { localDate, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

let api: FakeApi;

// jsdom has no ResizeObserver; the charts only need it to measure their width.
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const NOW = localDate(2026, 12, 21, 12);

// Only `Date` is faked, so timers, promises and userEvent run as usual.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const doneToday = () =>
  makeTask({
    status: "done",
    completedAt: localDate(2026, 12, 21, 9).toISOString(),
    title: "Done",
  });

function setup(ui: React.ReactElement, statsSince: string | null = null, failTasks = false) {
  api = createFakeApi({
    tasks: [doneToday()],
    settings: { ...DEFAULT_APP_SETTINGS, statsSince },
  });
  if (failTasks) {
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in again." }, "/tasks");
  }
  vi.stubGlobal("fetch", api.fetch);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  const wrapper = apiWrapper(api);
  if (failTasks) wrapper.client.removeQueries({ queryKey: queryKeys.tasks });
  render(ui, { wrapper: wrapper.Wrapper });
}

describe("StatsView on the API (#553)", () => {
  it("builds the numbers from the server's tasks", async () => {
    setup(<StatsView />);
    expect(await screen.findByText("Best streak")).toBeTruthy();
    expect(screen.getByText(/· 1 completed/)).toBeTruthy();
  });

  it("shows a load error with retry when the tasks can't be loaded", async () => {
    setup(<StatsView />, null, true);
    expect(await screen.findByText("Sign in again.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Best streak")).toBeTruthy();
  });

  it("counts all history again over PATCH /settings", async () => {
    setup(<StatsView />, "2026-12-01T00:00:00.000Z");
    await userEvent.click(await screen.findByRole("button", { name: "Count all history" }));
    expect(await screen.findByText("Built from the tasks you've completed.")).toBeTruthy();
    expect(api.writes()).toEqual(["PATCH /api/v1/settings"]);
  });
});

describe("StreakBadge on the API (#553)", () => {
  it("shows the streak from the server's tasks", async () => {
    setup(<StreakBadge />);
    expect(await screen.findByText("1-day streak")).toBeTruthy();
  });

  it("follows the server's stats start date", async () => {
    setup(<StreakBadge />, localDate(2026, 12, 22).toISOString());
    expect(await screen.findByText("Start a streak")).toBeTruthy();
  });
});

describe("Count all history (#564)", () => {
  const since = "2026-12-01T00:00:00.000Z";

  it("sends one request for a double click", async () => {
    setup(<StatsView />, since);
    const gate = api.hold();
    const button = await screen.findByRole("button", { name: "Count all history" });
    fireEvent.click(button);
    fireEvent.click(button);
    gate.release();
    expect(await screen.findByText("Built from the tasks you've completed.")).toBeTruthy();
    expect(api.writes()).toEqual(["PATCH /api/v1/settings"]);
  });

  it("says so when it fails and can be clicked again", async () => {
    setup(<StatsView />, since);
    api.failNext("PATCH");
    await userEvent.click(await screen.findByRole("button", { name: "Count all history" }));
    expect(await screen.findByText("Couldn't save — try again.")).toBeTruthy();
    expect(api.settings.statsSince).toBe(since);
    await userEvent.click(screen.getByRole("button", { name: "Count all history" }));
    expect(await screen.findByText("Built from the tasks you've completed.")).toBeTruthy();
  });
});
