// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import StatsResetPanel from "@/features/settings/components/StatsResetPanel";
import { startOfLocalDay } from "@/features/stats/lib/stats";
import { queryKeys } from "@/lib/api/queries";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import { localDate } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

let api: FakeApi;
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

function setup(statsSince: string | null) {
  api = createFakeApi({ settings: { ...DEFAULT_APP_SETTINGS, statsSince } });
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  render(<StatsResetPanel />, { wrapper: Wrapper });
}

describe("StatsResetPanel on the API (#553)", () => {
  it("saves today's start as statsSince on the server after one confirm", async () => {
    setup(null);
    await userEvent.click(screen.getByRole("button", { name: /Reset stats…/ }));
    expect(api.writes()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Reset stats" }));
    expect(await screen.findByRole("button", { name: "Count all history again" })).toBeTruthy();
    const patch = api.calls.find((c) => c.method === "PATCH");
    expect(patch).toEqual({
      method: "PATCH",
      path: "/api/v1/settings",
      body: { statsSince: startOfLocalDay(NOW).toISOString() },
    });
  });

  it("counts all history again with statsSince null", async () => {
    setup("2026-12-01T00:00:00.000Z");
    await userEvent.click(screen.getByRole("button", { name: "Count all history again" }));
    expect(await screen.findByText("Stats count every task you've ever completed.")).toBeTruthy();
    expect(api.settings.statsSince).toBeNull();
  });

  it("shows an error when the save fails", async () => {
    setup("2026-12-01T00:00:00.000Z");
    api.failNext("PATCH");
    await userEvent.click(screen.getByRole("button", { name: "Count all history again" }));
    expect(await screen.findByText("Couldn't save — try again.")).toBeTruthy();
  });
});

describe("StatsResetPanel when the settings can't be loaded (#564)", () => {
  it("says why instead of disappearing, and loads them on Try again", async () => {
    api = createFakeApi();
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in." }, "/settings");
    vi.stubGlobal("fetch", api.fetch);
    const { client, Wrapper } = apiWrapper(api);
    client.removeQueries({ queryKey: queryKeys.settings });
    render(<StatsResetPanel />, { wrapper: Wrapper });
    expect(await screen.findByText("Sign in.")).toBeTruthy();
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      await gate;
      return api.fetch(path, init);
    });
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("heading", { name: "Stats" })).toBeTruthy();
    expect(screen.getByText("Loading…")).toBeTruthy();
    answer();
    expect(await screen.findByRole("button", { name: /Reset stats…/ })).toBeTruthy();
  });
});
