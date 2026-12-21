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
