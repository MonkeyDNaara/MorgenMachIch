// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TrainingBackupBlock from "@/features/settings/components/TrainingBackupBlock";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/settings/lib/downloadFile", () => ({ downloadTextFile: vi.fn() }));

const fileWith = (sessions: number, skippedSessions = 0) =>
  JSON.stringify({
    app: "morgenmachich-training",
    version: 1,
    skipped: { exercises: 0, trainings: 0, workouts: skippedSessions },
    data: { exercises: [], trainings: [], workouts: Array.from({ length: sessions }, () => ({})) },
  });

let api: FakeApi;

beforeEach(() => {
  api = createFakeApi();
  api.training = { trainings: 1, workouts: 3, exercises: 2 };
  api.trainingFile = fileWith(3);
  vi.stubGlobal("fetch", api.fetch);
  vi.mocked(downloadTextFile).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const { Wrapper } = apiWrapper(api);
  render(<TrainingBackupBlock />, { wrapper: Wrapper });
}

const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Export training" });

async function exportFile() {
  await waitFor(() => expect(button().disabled).toBe(false));
  await userEvent.click(button());
}

describe("TrainingBackupBlock (#636)", () => {
  it("shows the counts and downloads the server's file, without storing it", async () => {
    setup();
    expect(await screen.findByText("1 training · 3 sessions · 2 exercises")).toBeTruthy();
    await exportFile();
    await waitFor(() =>
      expect(downloadTextFile).toHaveBeenCalledExactlyOnceWith(
        "morgenmachich-backup-training-test.json",
        api.trainingFile,
      ),
    );
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
  });

  it("can't be used without training data", async () => {
    api.training = { trainings: 0, workouts: 0, exercises: 0 };
    setup();
    expect(await screen.findByText("Nothing to export.")).toBeTruthy();
    expect(button().disabled).toBe(true);
  });

  it("downloads a file above a limit and says that it can't be imported", async () => {
    api.trainingFile = fileWith(5001);
    setup();
    await exportFile();
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /was downloaded, but it's too large to be imported: 5.?001 sessions \(at most 5.?000\)\./,
    );
    expect(downloadTextFile).toHaveBeenCalledTimes(1);
  });

  it("downloads a file with gaps and says what is missing", async () => {
    api.trainingFile = fileWith(2, 1);
    setup();
    await exportFile();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The file was downloaded, but it isn't complete: 1 session couldn't be exported, because the stored data is invalid.",
    );
    expect(downloadTextFile).toHaveBeenCalledTimes(1);
  });

  it.each([
    [500, "internal", "Something went wrong.", "Couldn't export your training data — try again."],
    [401, "unauthorized", "Sign in to continue.", "Sign in to continue."],
  ])("shows an error and saves nothing on a %i", async (status, code, message, shown) => {
    api.failNext("GET", { status, code, message }, "/training/backup");
    setup();
    await exportFile();
    expect((await screen.findByRole("alert")).textContent).toBe(shown);
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it.each([
    ["broken JSON", '{"data":'],
    ["another file", fileWith(1).replace("morgenmachich-training", "morgenmachich")],
  ])("doesn't save an answer that is no training file: %s", async (_, text) => {
    api.trainingFile = text;
    setup();
    await exportFile();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't export/);
    expect(downloadTextFile).not.toHaveBeenCalled();
  });
});
