// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import DangerZoneSection from "@/features/settings/components/DangerZoneSection";
import { queryKeys } from "@/lib/api/queries";
import { makeLabel, makeSeries, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

let api: FakeApi;
let client: QueryClient;

beforeEach(() => {
  api = createFakeApi({
    tasks: [makeTask(), makeTask()],
    series: [makeSeries()],
    labels: [makeLabel({ id: "l1", name: "Work" })],
  });
  vi.stubGlobal("fetch", api.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  render(<DangerZoneSection />, { wrapper: wrapper.Wrapper });
}

async function openConfirm() {
  const button = screen.getByRole("button", { name: /Delete all data/ });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  await userEvent.click(button);
}

describe("DangerZoneSection on the API (#553)", () => {
  it("names the server counts and says the account's data is deleted", async () => {
    setup();
    await openConfirm();
    expect(screen.getByText("2 tasks, 1 recurring series and 1 label")).toBeTruthy();
    expect(screen.getByText(/from your account on the server/)).toBeTruthy();
    expect(screen.queryByText(/export/i)).toBeNull();
    expect(api.writes()).toEqual([]);
  });

  it("deletes over DELETE /data and resets the query cache", async () => {
    setup();
    await openConfirm();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));
    expect(await screen.findByText("All data deleted.")).toBeTruthy();
    expect(api.writes()).toEqual(["DELETE /api/v1/data?confirm=delete-all-data"]);
    expect(api.tasks).toEqual([]);
    await waitFor(() => expect(client.getQueryData(queryKeys.tasks)).toBeUndefined());
  });

  it("reads the counts fresh on mount, not from an older cache", async () => {
    const wrapper = apiWrapper(api);
    client = wrapper.client;
    client.setQueryData(queryKeys.dataCounts, { tasks: 0, taskSeries: 0, labels: 0 });
    render(<DangerZoneSection />, { wrapper: wrapper.Wrapper });
    await openConfirm();
    expect(screen.getByText("2 tasks, 1 recurring series and 1 label")).toBeTruthy();
  });

  it("names the owner's training data, which a backup doesn't contain (#597)", async () => {
    api.training = { trainings: 1, workouts: 3, exercises: 2 };
    setup();
    await openConfirm();
    expect(
      screen.getByText(
        "2 tasks, 1 recurring series, 1 label, 1 training, 3 sessions and 2 exercises",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /A backup doesn't contain your training data: save it first with “Export training”/,
      ),
    ).toBeTruthy();
  });

  it("can be used when only training data is left, and not when nothing is (#597)", async () => {
    Object.assign(api, { tasks: [], series: [], labels: [] });
    api.training = { trainings: 0, workouts: 0, exercises: 1 };
    setup();
    await openConfirm();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));
    expect(await screen.findByText("Nothing to delete.")).toBeTruthy();
  });

  it("names dashboard entries and can be used when only these are left (#426)", async () => {
    Object.assign(api, { tasks: [], series: [], labels: [] });
    api.dashboard = { dashboardEntries: 2, dashboardItems: 1 };
    setup();
    await openConfirm();
    expect(
      screen.getByText("0 tasks, 0 recurring series, 0 labels and 3 dashboard entries"),
    ).toBeTruthy();
    expect(screen.getByText(/labels and dashboard entries from your account/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));
    expect(await screen.findByText("Nothing to delete.")).toBeTruthy();
  });

  it("says nothing about training to everyone else (#597)", async () => {
    setup();
    await openConfirm();
    expect(screen.queryByText(/training/i)).toBeNull();
  });

  it("sends nothing on Cancel", async () => {
    setup();
    await openConfirm();
    await userEvent.click(screen.getByRole("button", { name: "Cancel deleting all data" }));
    expect(api.writes()).toEqual([]);
  });

  it("shows the rate limit (429) and keeps the data", async () => {
    api.failNext("DELETE", {
      status: 429,
      code: "rate_limited",
      message: "Too many imports or deletes. Try again in a few minutes.",
    });
    setup();
    await openConfirm();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Too many imports or deletes/)).toBeTruthy();
    expect(api.tasks).toHaveLength(2);
  });
});

describe("DangerZoneSection after a timeout (#564)", () => {
  it("loads everything again and doesn't claim that nothing changed", async () => {
    setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await openConfirm();
    api.timeOutNext("DELETE");
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));
    expect(await screen.findByText(/Check whether your change was saved/)).toBeTruthy();
    expect(screen.queryByText(/nothing was changed/)).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [] });
  });
});
