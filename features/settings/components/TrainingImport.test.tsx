// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import TrainingImport from "@/features/settings/components/TrainingImport";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { queryKeys } from "@/lib/api/queries";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/settings/lib/downloadFile", () => ({ downloadTextFile: vi.fn() }));

const time = "2026-12-20T08:00:00.000Z";
const exercise = (name: string, deletedAt: string | null = null) => ({
  id: crypto.randomUUID(),
  name,
  kind: "strength",
  createdAt: time,
  updatedAt: time,
  deletedAt,
});
const fileWith = (exercises: unknown[], skippedSessions = 0) =>
  JSON.stringify({
    app: "morgenmachich-training",
    version: 1,
    exportedAt: time,
    skipped: { exercises: 0, trainings: 0, workouts: skippedSessions },
    data: { exercises, trainings: [], workouts: [] },
  });

let api: FakeApi;
let client: QueryClient;

beforeEach(() => {
  api = createFakeApi();
  api.training = { trainings: 1, workouts: 3, exercises: 2 };
  api.trainingFile = fileWith([exercise("Old")]);
  vi.stubGlobal("fetch", api.fetch);
  vi.mocked(downloadTextFile).mockReset();
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

async function choose(text: string, size?: number) {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  const { container } = render(<TrainingImport />, { wrapper: wrapper.Wrapper });
  const file = new File([text], "training.json", { type: "application/json" });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  await userEvent.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, file);
}
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const REPLACE = "Replace training data with this file";

describe("TrainingImport (#637)", () => {
  it("previews both sides, saves a copy first, then replaces the data", async () => {
    await choose(fileWith([exercise("New"), exercise("Gone", time)]));
    // A deleted exercise isn't counted, like in the account.
    expect(await screen.findByText("0 trainings · 0 sessions · 1 exercise")).toBeTruthy();
    expect(await screen.findByText("1 training · 3 sessions · 2 exercises")).toBeTruthy();
    expect(api.writes()).toEqual([]);
    client.setQueryData(queryKeys.tasks, []);

    await click(REPLACE);
    expect((await screen.findByText(/^Import complete/)).textContent).toMatch(
      /^Import complete — 0 trainings · 0 sessions · 1 exercise restored\. Your previous training data was downloaded first\.$/,
    );
    expect(downloadTextFile).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/training-before-import/),
      api.trainingFile,
    );
    const order = api.calls.map((call) => `${call.method} ${call.path}`);
    expect(order.indexOf("GET /api/v1/training/backup")).toBeLessThan(
      order.indexOf("PUT /api/v1/training/backup"),
    );
    await waitFor(() => expect(client.getQueryData(queryKeys.tasks)).toBeUndefined());
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
  });

  it("sends nothing when cancelled", async () => {
    await choose(fileWith([exercise("New")]));
    await click("Cancel training restore");
    expect(api.writes()).toEqual([]);
    expect(downloadTextFile).not.toHaveBeenCalled();
    expect(screen.getByText("Choose training file…")).toBeTruthy();
  });

  it("doesn't download a copy of nothing", async () => {
    api.training = { trainings: 0, workouts: 0, exercises: 0 };
    await choose(fileWith([exercise("New")]));
    expect(await screen.findByText(/nothing will be overwritten/)).toBeTruthy();
    await click(REPLACE);
    await screen.findByText(/^Import complete/);
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it.each([
    ["the server fails", () => api.failNext("GET", { status: 500 }, "/training/backup")],
    ["the answer is no training file", () => (api.trainingFile = "{}")],
    [
      "the browser can't save it",
      () =>
        vi.mocked(downloadTextFile).mockImplementation(() => {
          throw new Error("no");
        }),
    ],
  ])("imports nothing without a safety copy: %s", async (_, breakIt) => {
    breakIt();
    await choose(fileWith([exercise("New")]));
    await click(REPLACE);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Nothing was imported, your training data was not changed. The safety copy couldn't be downloaded. Try again.",
    );
    expect(api.writes()).toEqual([]);
  });

  it("says that nothing changed when the connection drops during the safety copy", async () => {
    await choose(fileWith([exercise("New")]));
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    await click(REPLACE);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /^Nothing was imported, your training data was not changed\. No connection/,
    );
    expect(api.writes()).toEqual([]);
  });

  it("asks again when the safety copy couldn't be imported at all", async () => {
    api.trainingFile = fileWith([exercise("Twice"), exercise("twice")]);
    await choose(fileWith([exercise("New")]));
    await click(REPLACE);
    expect((await screen.findByRole("alert")).textContent).toBe(
      `Nothing was imported yet. The safety copy was downloaded, but it can't be imported again. More than one exercise is named "Twice".`,
    );
    expect(api.writes()).toEqual([]);
  });

  it("accepts a file without the list of gaps, like the server", async () => {
    const file = JSON.parse(fileWith([exercise("New")]));
    delete file.skipped;
    await choose(JSON.stringify(file));
    expect(await screen.findByRole("button", { name: REPLACE })).toBeTruthy();
  });

  it("asks again when the safety copy has gaps", async () => {
    api.trainingFile = fileWith([exercise("Old")], 2);
    await choose(fileWith([exercise("New")]));
    await click(REPLACE);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Nothing was imported yet. The safety copy was downloaded, but it can't bring everything back: 2 sessions couldn't be exported.",
    );
    expect(api.writes()).toEqual([]);
    await click("Replace anyway, training data");
    expect((await screen.findByText(/^Import complete/)).textContent).toMatch(
      /but that copy can't bring everything back\.$/,
    );
    expect(api.writes()).toHaveLength(1);
  });

  it("doesn't claim that nothing was imported after the import was sent", async () => {
    api.trainingFile = fileWith([exercise("Old")], 2);
    await choose(fileWith([exercise("New")]));
    await click(REPLACE);
    await screen.findByText(/Nothing was imported yet/);
    api.timeOutNext("PUT", "/training/backup");
    await click("Replace anyway, training data");
    expect(await screen.findByText(/didn't answer in time/)).toBeTruthy();
    expect(screen.queryByText(/Nothing was imported/)).toBeNull();
    // A retry asks again about its own copy.
    expect(screen.getByRole("button", { name: REPLACE })).toBeTruthy();
  });

  it("asks again when the safety copy is too large", async () => {
    api.trainingFile = fileWith(Array.from({ length: 501 }, (_, i) => exercise(`E${i}`)));
    await choose(fileWith([exercise("New")]));
    await click(REPLACE);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /can't be imported again because it is too large: 501 exercises \(at most 500\)\.$/,
    );
    expect(api.writes()).toEqual([]);
  });

  it("imports nothing offline", async () => {
    await choose(fileWith([exercise("New")]));
    onlineManager.setOnline(false);
    await click(REPLACE);
    await screen.findByRole("alert");
    expect(api.writes()).toEqual([]);
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it("shows the server's reasons", async () => {
    api.failNext(
      "PUT",
      { status: 429, code: "rate_limited", message: "Too many imports or deletes." },
      "/training/backup",
    );
    await choose(fileWith([exercise("New")]));
    await click(REPLACE);
    expect((await screen.findByRole("alert")).textContent).toBe("Too many imports or deletes.");
  });

  it("refuses a broken or too large file before sending anything", async () => {
    await choose(fileWith([exercise("Twice"), exercise("twice")]));
    expect(await screen.findByText('More than one exercise is named "Twice".')).toBeTruthy();
    expect(screen.getByText(/Couldn't import training.json — nothing was changed/)).toBeTruthy();
    cleanup();
    await choose(fileWith([]), 6 * 1024 * 1024);
    expect(
      await screen.findByText(/The file is 6 MB — training files can be at most/),
    ).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });

  it("says when the chosen file itself has gaps", async () => {
    await choose(fileWith([exercise("New")], 1));
    expect(
      await screen.findByText("The file isn't complete: 1 session couldn't be exported."),
    ).toBeTruthy();
  });
});
