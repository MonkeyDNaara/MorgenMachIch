// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DataSection from "@/features/settings/components/DataSection";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { makeLabel, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/settings/lib/downloadFile", () => ({ downloadTextFile: vi.fn() }));

let api: FakeApi;

beforeEach(() => {
  api = createFakeApi({
    tasks: [makeTask({ title: "Kept" })],
    labels: [makeLabel({ id: "l1", name: "Work" })],
  });
  vi.stubGlobal("fetch", api.fetch);
  vi.mocked(downloadTextFile).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function setup() {
  const { Wrapper } = apiWrapper(api);
  render(<DataSection />, { wrapper: Wrapper });
}

describe("DataSection on the API (#553)", () => {
  it("shows the server's counts", async () => {
    setup();
    expect(await screen.findByText("1 task · 0 recurring series · 1 label")).toBeTruthy();
    expect(screen.getByText(/stored in your account/)).toBeTruthy();
  });

  it("counts the dashboard entries of the backup, if there are any (#426)", async () => {
    api.dashboard = { dashboardEntries: 1, dashboardItems: 4 };
    setup();
    expect(
      await screen.findByText("1 task · 0 recurring series · 1 label · 1 dashboard entry"),
    ).toBeTruthy();
  });

  it("tells only the owner that training data is not in the backup (#597)", async () => {
    setup();
    await screen.findByText("1 task · 0 recurring series · 1 label");
    expect(screen.queryByText(/not part of the backup/)).toBeNull();
    cleanup();
    api.training = { trainings: 1, workouts: 0, exercises: 0 };
    setup();
    expect(
      await screen.findByText(/sessions and exercises are not part of the backup/),
    ).toBeTruthy();
  });

  it("exports the server's backup under the server's file name", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Export backup/ }));
    await waitFor(() => expect(downloadTextFile).toHaveBeenCalledTimes(1));
    const [fileName, text] = vi.mocked(downloadTextFile).mock.calls[0];
    expect(fileName).toBe("morgenmachich-backup-test.json");
    expect(JSON.parse(text).data.tasks[0].title).toBe("Kept");
    expect(await screen.findByText(/Last exported:/)).toBeTruthy();
  });

  it("shows an error when the export fails", async () => {
    api.failNext("GET", { status: 500 }, "/backup");
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Export backup/ }));
    expect(await screen.findByText("Couldn't export your data — try again.")).toBeTruthy();
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it.each([
    [401, "unauthorized", "Sign in to continue."],
    [403, "forbidden", "This key may not read."],
  ])(
    "shows the API's own message when the export answers %i (#554)",
    async (status, code, message) => {
      api.failNext("GET", { status, code, message }, "/backup");
      setup();
      await userEvent.click(screen.getByRole("button", { name: /Export backup/ }));
      expect(await screen.findByText(message)).toBeTruthy();
      expect(downloadTextFile).not.toHaveBeenCalled();
    },
  );
});

describe("DataSection last export (#564)", () => {
  it("says the date belongs to this browser and doesn't push for an export", async () => {
    setup();
    expect(await screen.findByText("Last exported: never (in this browser)")).toBeTruthy();
    expect(screen.queryByText(/haven't exported a backup/)).toBeNull();
  });

  it("keeps quiet about an old export", async () => {
    window.localStorage.setItem("morgenmachich:lastExportedAt", "2025-01-05T10:00:00.000Z");
    setup();
    expect(await screen.findByText(/^Last exported: .*2025.* \(in this browser\)$/)).toBeTruthy();
    expect(screen.queryByText(/days old/)).toBeNull();
  });
});
