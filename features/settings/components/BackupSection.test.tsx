// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BackupSection from "@/features/settings/components/BackupSection";
import DangerZoneSection from "@/features/settings/components/DangerZoneSection";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";
import { buildBackup, serializeBackup } from "@/lib/domain/backup";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/settings/lib/downloadFile", () => ({ downloadTextFile: vi.fn() }));

const time = "2026-12-20T08:00:00.000Z";
const taskFile = serializeBackup(
  buildBackup({
    tasks: [makeTask({ title: "New" })],
    taskSeries: [],
    labels: [],
    settings: DEFAULT_APP_SETTINGS,
  }),
);
const trainingFile = (skippedSessions = 0) =>
  JSON.stringify({
    app: "morgenmachich-training",
    version: 1,
    exportedAt: time,
    skipped: { exercises: 0, trainings: 0, workouts: skippedSessions },
    data: { exercises: [], trainings: [], workouts: [] },
  });

const TOO_LARGE = /too large to be imported: more than/;
const INCOMPLETE = /isn't complete: 1 session couldn't be exported, because/;

let api: FakeApi;

beforeEach(() => {
  // A backup above the import limit and a training file with a gap: both blocks get a notice.
  api = createFakeApi({ tasks: [makeTask({ title: "x".repeat(MAX_IMPORT_BYTES) })] });
  api.training = { trainings: 1, workouts: 3, exercises: 2 };
  api.trainingFile = trainingFile(1);
  vi.stubGlobal("fetch", api.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function setup(isOwner = true) {
  const { Wrapper } = apiWrapper(api);
  render(
    <>
      <BackupSection isOwner={isOwner} />
      <DangerZoneSection />
    </>,
    { wrapper: Wrapper },
  );
}

const block = (name: "Tasks" | "Training") => within(screen.getByRole("group", { name }));
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

async function choose(name: "Tasks" | "Training", text: string) {
  const label = name === "Tasks" ? /Choose backup file/ : /Choose training file/;
  await userEvent.upload(
    block(name).getByLabelText<HTMLInputElement>(label),
    new File([text], "file.json", { type: "application/json" }),
  );
}

async function exportBoth() {
  await click("Export backup");
  await block("Tasks").findByText(TOO_LARGE);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Export training" });
  await waitFor(() => expect(button.disabled).toBe(false));
  await userEvent.click(button);
  await block("Training").findByText(INCOMPLETE);
}

const notices = () => ({
  tasks: block("Tasks").queryByText(TOO_LARGE) !== null,
  training: block("Training").queryByText(INCOMPLETE) !== null,
});

async function startImport(name: "Tasks" | "Training") {
  if (name === "Tasks") {
    await choose(name, taskFile);
    // The safety backup is above the limit too: the second confirm.
    await click("Replace everything with this file");
    await screen.findByRole("button", { name: "Replace anyway, tasks" });
  } else {
    await choose(name, trainingFile());
    await click("Replace training data with this file");
    await screen.findByRole("button", { name: "Replace anyway, training data" });
  }
}
const confirmImport = (name: "Tasks" | "Training") =>
  click(name === "Tasks" ? "Replace anyway, tasks" : "Replace anyway, training data");

const CASES = [
  ["Tasks", "/backup", { tasks: false, training: true }],
  ["Training", "/training/backup", { tasks: true, training: false }],
] as const;

describe("BackupSection notices about the last export (#670)", () => {
  it.each(CASES)(
    "drops the notice of the %s block after its import, not the other one",
    async (name, _, after) => {
      setup();
      await exportBoth();
      await startImport(name);
      expect(notices()).toEqual({ tasks: true, training: true });
      await confirmImport(name);
      await block(name).findByText(/^Import complete/);
      expect(notices()).toEqual(after);
    },
  );

  it.each(CASES)("keeps both when the %s import fails", async (name, path) => {
    setup();
    await exportBoth();
    await startImport(name);
    api.failNext("PUT", { status: 500 }, path);
    await confirmImport(name);
    expect(await block(name).findByText(/was not changed/)).toBeTruthy();
    expect(notices()).toEqual({ tasks: true, training: true });
  });

  it.each([
    ["Tasks", "Cancel tasks restore"],
    ["Training", "Cancel training restore"],
  ] as const)("keeps both when the %s import is cancelled", async (name, cancel) => {
    setup();
    await exportBoth();
    await startImport(name);
    await click(cancel);
    expect(notices()).toEqual({ tasks: true, training: true });
    expect(api.writes()).toEqual([]);
  });

  async function deleteAll() {
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Delete all data" });
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    await click("Yes, delete everything");
  }

  it("drops both after Delete all data", async () => {
    setup();
    await exportBoth();
    await deleteAll();
    await screen.findByText("All data deleted.");
    expect(notices()).toEqual({ tasks: false, training: false });
  });

  it("keeps both when Delete all data fails", async () => {
    setup();
    await exportBoth();
    api.failNext("DELETE", { status: 500 });
    await deleteAll();
    await screen.findByText(/Couldn't delete your data/);
    expect(notices()).toEqual({ tasks: true, training: true });
  });
});

describe("BackupSection with a file for the other block (#670)", () => {
  it("refuses a training file in Tasks and names Training", async () => {
    setup();
    await choose("Tasks", trainingFile());
    expect(
      await block("Tasks").findByText(
        'This is a training file. Restore it under "Training" in "Backup and restore".',
      ),
    ).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });

  it("refuses a task backup in Training and names Tasks", async () => {
    setup();
    await choose("Training", taskFile);
    expect(
      await block("Training").findByText(
        'This is a backup of your tasks. Restore it under "Tasks" in "Backup and restore".',
      ),
    ).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });

  it("points nobody but the owner to a training block", async () => {
    api.training = undefined;
    setup(false);
    await choose("Tasks", trainingFile());
    expect(
      await screen.findByText("This doesn't look like a MorgenMachIch backup file."),
    ).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Training" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/"Training"/);
  });
});

describe("BackupSection names (#670)", () => {
  it("gives the buttons of both previews names of their own", async () => {
    setup();
    await choose("Tasks", taskFile);
    await choose("Training", trainingFile());
    const names = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("Cancel tasks restore");
    expect(names).toContain("Cancel training restore");
  });
});

/** Keeps back the next request of `method` to `path` until the returned function is called. */
function delayNext(method: string, path: string): () => void {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let waiting = true;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (waiting && url === `/api/v1${path}` && (init?.method ?? "GET") === method) {
      waiting = false;
      await gate;
    }
    return api.fetch(url, init);
  });
  return release;
}

describe("BackupSection with an export overtaken by an import (#670)", () => {
  it.each([
    ["Tasks", "/backup", "Export backup"],
    ["Training", "/training/backup", "Export training"],
  ] as const)("says nothing about the old %s data", async (name, path, exportName) => {
    setup();
    const release = delayNext("GET", path);
    const button = block(name).getByRole<HTMLButtonElement>("button", { name: exportName });
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    // The import reads its own safety copy, which isn't kept back.
    await startImport(name);
    await confirmImport(name);
    await block(name).findByText(/^Import complete/);
    release();
    await waitFor(() => expect(button.textContent).toBe(exportName));
    expect(notices()).toEqual({ tasks: false, training: false });
  });
});

describe("BackupSection names while busy (#670)", () => {
  it.each([
    ["Tasks", "/backup", "Export backup", "Exporting… tasks"],
    ["Training", "/training/backup", "Export training", "Exporting… training"],
  ] as const)("names the block of a running %s export", async (name, path, exportName, busy) => {
    setup();
    const release = delayNext("GET", path);
    const button = block(name).getByRole<HTMLButtonElement>("button", { name: exportName });
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
    expect(block(name).getByRole("button", { name: busy })).toBe(button);
    release();
    await waitFor(() => expect(button.textContent).toBe(exportName));
  });

  it.each([
    ["Tasks", "/backup", "Importing… tasks"],
    ["Training", "/training/backup", "Importing… training data"],
  ] as const)("names the block of a running %s import", async (name, path, busy) => {
    setup();
    await startImport(name);
    const release = delayNext("PUT", path);
    await confirmImport(name);
    expect(await block(name).findByRole("button", { name: busy })).toBeTruthy();
    release();
    await block(name).findByText(/^Import complete/);
  });
});
