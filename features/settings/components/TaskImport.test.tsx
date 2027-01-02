// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import TaskImport from "@/features/settings/components/TaskImport";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { queryKeys } from "@/lib/api/queries";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";
import { buildBackup, serializeBackup } from "@/lib/domain/backup";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";
import type { BackupDashboardEntry } from "@/lib/types/dashboard";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/settings/lib/downloadFile", () => ({ downloadTextFile: vi.fn() }));

let api: FakeApi;
let client: QueryClient;

const backupText = (titles: string[], dashboardEntries?: BackupDashboardEntry[]) =>
  serializeBackup(
    buildBackup({
      tasks: titles.map((title) => makeTask({ title })),
      taskSeries: [],
      labels: [],
      settings: DEFAULT_APP_SETTINGS,
      ...(dashboardEntries && { dashboardEntries }),
    }),
  );

beforeEach(() => {
  api = createFakeApi({ tasks: [makeTask({ title: "Old" })] });
  vi.stubGlobal("fetch", api.fetch);
  vi.mocked(downloadTextFile).mockClear();
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

function setup() {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  const { container } = render(<TaskImport />, { wrapper: wrapper.Wrapper });
  return container.querySelector<HTMLInputElement>('input[type="file"]')!;
}

async function choose(input: HTMLInputElement, text: string, size?: number) {
  const file = new File([text], "backup.json", { type: "application/json" });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  await userEvent.upload(input, file);
}

describe("TaskImport on the API (#553)", () => {
  it("refuses a file above 5 MB before sending anything", async () => {
    const input = setup();
    await choose(input, backupText(["New"]), 6 * 1024 * 1024);
    expect(await screen.findByText(/backups can be at most 5 MB/)).toBeTruthy();
    expect(screen.getByText(/The file is 6 MB/)).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });

  it("sends nothing when the preview is cancelled", async () => {
    const input = setup();
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(screen.getByRole("button", { name: "Cancel tasks restore" }));
    expect(api.writes()).toEqual([]);
    expect(api.tasks.map((t) => t.title)).toEqual(["Old"]);
  });

  it("says the account's server data is replaced, downloads a safety backup, then imports", async () => {
    const input = setup();
    await choose(input, backupText(["New A", "New B"]));
    expect(
      await screen.findByText(
        /deletes all tasks, recurring series and labels in your account on the server/,
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );

    expect(await screen.findByText(/Import complete — 2 tasks/)).toBeTruthy();
    const order = api.calls.map((c) => `${c.method} ${c.path}`);
    expect(order.indexOf("GET /api/v1/backup")).toBeLessThan(order.indexOf("PUT /api/v1/backup"));
    expect(vi.mocked(downloadTextFile).mock.calls[0][0]).toMatch(/before-import/);
    expect(api.tasks.map((t) => t.title)).toEqual(["New A", "New B"]);
  });

  it("resets the whole query cache after the import", async () => {
    const input = setup();
    expect(client.getQueryData(queryKeys.tasks)).toHaveLength(1);
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    await screen.findByText(/Import complete/);
    await waitFor(() => expect(client.getQueryData(queryKeys.tasks)).toBeUndefined());
  });

  it("skips the safety backup when the account is empty", async () => {
    api.tasks = [];
    const input = setup();
    await choose(input, backupText(["New"]));
    expect(await screen.findByText(/Your account is empty/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    await screen.findByText(/Import complete — 1 task /);
    expect(api.calls.some((c) => c.path === "/api/v1/backup" && c.method === "GET")).toBe(false);
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it("saves and names dashboard entries, also when the account has nothing else (#426)", async () => {
    api.tasks = [];
    api.dashboard = { dashboardEntries: 3, dashboardItems: 1 };
    const input = setup();
    await choose(input, backupText(["New"], []));
    expect(await screen.findByText(/· 3 dashboard entries/)).toBeTruthy();
    expect(screen.getByText(/deletes all tasks, .*labels and dashboard entries in/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    await screen.findByText(/Import complete — 1 task · 0 recurring series · 0 labels restored/);
    expect(downloadTextFile).toHaveBeenCalledTimes(1);
  });

  it("doesn't say an older file replaces the dashboard entries (#426)", async () => {
    api.dashboard = { dashboardEntries: 3, dashboardItems: 0 };
    const input = setup();
    await choose(input, backupText(["New"]));
    expect(await screen.findByText(/· 3 dashboard entries/)).toBeTruthy();
    expect(screen.getByText(/deletes all tasks, recurring series and labels in/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    await screen.findByText(/Import complete — 1 task · 0 recurring series · 0 labels restored/);
  });

  it("downloads the safety backup when data arrived after the screen loaded its counts", async () => {
    api.tasks = [];
    const input = setup();
    await choose(input, backupText(["New"]));
    expect(await screen.findByText(/Your account is empty/)).toBeTruthy();
    // Another tab adds a task: the counts on screen are now older than the server.
    api.tasks = [makeTask({ title: "Added elsewhere" })];
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    await screen.findByText(/Import complete/);
    const order = api.calls.map((c) => `${c.method} ${c.path}`);
    expect(order.indexOf("GET /api/v1/backup")).toBeGreaterThan(-1);
    expect(order.indexOf("GET /api/v1/backup")).toBeLessThan(order.indexOf("PUT /api/v1/backup"));
    expect(downloadTextFile).toHaveBeenCalledTimes(1);
  });

  it("imports nothing when the safety backup can't be downloaded", async () => {
    api.failNext("GET", { status: 500 }, "/backup");
    const input = setup();
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(
      await screen.findByText(/Import failed — your existing data was not changed/),
    ).toBeTruthy();
    expect(api.writes()).toEqual([]);
    expect(downloadTextFile).not.toHaveBeenCalled();
    expect(api.tasks.map((t) => t.title)).toEqual(["Old"]);
  });

  it("shows the rate limit (429) and keeps the data", async () => {
    api.failNext("PUT", {
      status: 429,
      code: "rate_limited",
      message: "Too many imports or deletes. Try again in a few minutes.",
    });
    const input = setup();
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText(/Too many imports or deletes/)).toBeTruthy();
    expect(api.tasks.map((t) => t.title)).toEqual(["Old"]);
  });

  it("lists the problems of a file the server refused (422)", async () => {
    api.failNext("PUT", {
      status: 422,
      code: "validation",
      message: "Invalid backup",
      details: ["The file has more than 5,000 tasks."],
    });
    const input = setup();
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText("The server refused this file:")).toBeTruthy();
    expect(screen.getByText("The file has more than 5,000 tasks.")).toBeTruthy();
  });

  it("shows the size limit message of a 413", async () => {
    api.failNext("PUT", {
      status: 413,
      code: "payload_too_large",
      message: "The request body is larger than 5 MB.",
    });
    const input = setup();
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText("The request body is larger than 5 MB.")).toBeTruthy();
  });
});

describe("TaskImport after a timeout (#564)", () => {
  it("loads everything again and doesn't claim that nothing changed", async () => {
    const input = setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    api.timeOutNext("PUT");
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText(/Check whether your change was saved/)).toBeTruthy();
    expect(screen.queryByText(/was not changed/)).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [] });
  });

  it("loads nothing again when the safety backup times out: no import was sent (#663)", async () => {
    const message = "Reading your data took too long. Try again shortly.";
    api.failNext("GET", { status: 503, code: "timeout", message }, "/backup");
    const input = setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText(/your existing data was not changed/)).toBeTruthy();
    expect(api.writes()).toEqual([]);
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("TaskImport result and preview (#564)", () => {
  it("counts the tasks of the file apart from the upcoming ones the server adds", async () => {
    const input = setup();
    const real = api.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const response = await real(path, init);
      if (init?.method !== "PUT") return response;
      const { data } = await response.json();
      return new Response(JSON.stringify({ data: { ...data, tasks: data.tasks + 3 } }));
    });
    await choose(input, backupText(["New A", "New B"]));
    await userEvent.click(
      await screen.findByRole("button", { name: "Replace everything with this file" }),
    );
    expect(
      await screen.findByText(
        /Import complete — 2 tasks · 0 recurring series · 0 labels restored, 3 upcoming tasks added\./,
      ),
    ).toBeTruthy();
  });

  it("leaves out the added part when there is none", async () => {
    const input = setup();
    await choose(input, backupText(["New"]));
    await userEvent.click(
      await screen.findByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText(/0 labels restored\./)).toBeTruthy();
    expect(screen.queryByText(/upcoming/)).toBeNull();
  });

  it("says so when the account's counts can't be loaded", async () => {
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in." }, "/data");
    const input = setup();
    await choose(input, backupText(["New"]));
    expect(await screen.findByText(/couldn't be loaded/)).toBeTruthy();
  });

  it("doesn't wait forever offline: says so in the preview and refuses the import", async () => {
    onlineManager.setOnline(false);
    const input = setup();
    await choose(input, backupText(["New"]));
    expect(await screen.findByText(/not available offline/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("You're offline.");
    expect(api.writes()).toEqual([]);
  });
});

describe("TaskImport with a safety backup above 5 MB (#662)", () => {
  const replace = () =>
    userEvent.click(screen.getByRole("button", { name: "Replace everything with this file" }));
  const replaceAnyway = () =>
    userEvent.click(screen.getByRole("button", { name: "Replace anyway, tasks" }));

  beforeEach(() => {
    api.tasks = [makeTask({ title: "x".repeat(MAX_IMPORT_BYTES) })];
  });

  async function preview() {
    const input = setup();
    await choose(input, backupText(["New"]));
    await screen.findByText(/In your account now:/);
  }

  it("downloads it, replaces nothing and says why", async () => {
    await preview();
    await replace();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Nothing was imported yet. The safety backup was downloaded, but it can't be imported again because it is more than 5 MB.",
    );
    expect(downloadTextFile).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadTextFile).mock.calls[0][0]).toMatch(/before-import/);
    expect(api.writes()).toEqual([]);
  });

  it("replaces the data on the second confirm, with a fresh safety backup", async () => {
    await preview();
    await replace();
    await screen.findByRole("alert");
    await replaceAnyway();
    expect(await screen.findByText(/Import complete — 1 task /)).toBeTruthy();
    expect(screen.getByText(/that file is too large to be imported/)).toBeTruthy();
    expect(downloadTextFile).toHaveBeenCalledTimes(2);
    expect(api.tasks.map((t) => t.title)).toEqual(["New"]);
  });

  it("asks again after Cancel", async () => {
    await preview();
    await replace();
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Cancel tasks restore" }));
    await choose(document.querySelector<HTMLInputElement>('input[type="file"]')!, backupText([]));
    await screen.findByText(/In your account now:/);
    expect(screen.queryByRole("alert")).toBeNull();
    await replace();
    await screen.findByRole("alert");
    expect(api.writes()).toEqual([]);
  });

  it("asks again after an import that failed on the second confirm", async () => {
    const puts = () => api.calls.filter((call) => call.method === "PUT").length;
    await preview();
    await replace();
    await screen.findByRole("alert");
    api.failNext("PUT", { status: 500 }, "/backup");
    await replaceAnyway();
    expect(await screen.findByText(/your existing data was not changed/)).toBeTruthy();
    expect(screen.queryByText(/Nothing was imported yet/)).toBeNull();
    expect(puts()).toBe(1);

    await replace();
    expect(await screen.findByText(/Nothing was imported yet/)).toBeTruthy();
    expect(downloadTextFile).toHaveBeenCalledTimes(3);
    expect(puts()).toBe(1);
  });

  it("imports nothing when the backup of the second confirm can't be downloaded", async () => {
    await preview();
    await replace();
    await screen.findByRole("alert");
    api.failNext("GET", { status: 500 }, "/backup");
    await replaceAnyway();
    expect(await screen.findByText(/your existing data was not changed/)).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });
});

describe("TaskImport with an older, indented file (#662)", () => {
  it("imports it as before", async () => {
    const input = setup();
    await choose(input, JSON.stringify(JSON.parse(backupText(["New"])), null, 2));
    await screen.findByText(/In your account now:/);
    await userEvent.click(
      screen.getByRole("button", { name: "Replace everything with this file" }),
    );
    expect(await screen.findByText(/Import complete — 1 task /)).toBeTruthy();
    expect(api.tasks.map((t) => t.title)).toEqual(["New"]);
  });
});
