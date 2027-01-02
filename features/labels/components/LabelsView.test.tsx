// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import LabelsView from "@/features/labels/components/LabelsView";
import { queryKeys } from "@/lib/api/queries";
import type { Label } from "@/lib/types";
import { makeLabel, makeSeries, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

let api: FakeApi;
let client: QueryClient;
const cachedLabels = () => client.getQueryData<Label[]>(queryKeys.labels) ?? [];

beforeEach(() => {
  api = createFakeApi({
    labels: [makeLabel({ id: "l1", name: "Work" }), makeLabel({ id: "l2", name: "Home" })],
    tasks: [
      makeTask({ id: "t1", labelIds: ["l1"] }),
      makeTask({ id: "t2", labelIds: ["l1", "l2"] }),
    ],
    series: [makeSeries({ id: "s1", labelIds: ["l1"] })],
  });
  vi.stubGlobal("fetch", api.fetch);
  onlineManager.setOnline(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

function setup({ cached = true } = {}) {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  if (!cached) client.removeQueries({ queryKey: queryKeys.labels });
  render(<LabelsView />, { wrapper: wrapper.Wrapper });
}

describe("LabelsView list (#552)", () => {
  it("lists the cached labels sorted by name with their task counts", () => {
    setup();
    expect(screen.getByText("2 labels")).toBeTruthy();
    const names = screen.getAllByText(/^(Home|Work)$/).map((node) => node.textContent);
    expect(names).toEqual(["Home", "Work"]);
    expect(screen.getByText("2 tasks")).toBeTruthy();
    expect(screen.getByText("1 task")).toBeTruthy();
  });

  it("shows a load error with retry when the list can't be loaded", async () => {
    api.failNext(
      "GET",
      { status: 401, code: "unauthorized", message: "Sign in again." },
      "/labels",
    );
    setup({ cached: false });
    expect(await screen.findByText("Sign in again.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Work")).toBeTruthy();
  });
});

describe("LabelsView create and rename (#552)", () => {
  it("creates a label over POST and shows the server's label", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    await userEvent.type(screen.getByPlaceholderText("Label name"), " Garden ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Garden")).toBeTruthy();
    expect(api.calls.find((c) => c.method === "POST")).toMatchObject({
      path: "/api/v1/labels",
      body: { name: "Garden" },
    });
    expect(cachedLabels().map((label) => label.name)).toContain("Garden");
  });

  it("renames a label over PATCH", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit Work" }));
    const field = screen.getByPlaceholderText("Label name");
    await userEvent.clear(field);
    await userEvent.type(field, "Job");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Job")).toBeTruthy();
    expect(api.calls.find((c) => c.method === "PATCH")).toMatchObject({
      path: "/api/v1/labels/l1",
      body: { name: "Job" },
    });
  });

  it("refuses a name that matches another label without calling the server", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    await userEvent.type(screen.getByPlaceholderText("Label name"), "home");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("A label named “Home” already exists.")).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });

  it("keeps the form open with the error when the server refuses", async () => {
    setup();
    api.failNext("POST");
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    await userEvent.type(screen.getByPlaceholderText("Label name"), "Garden");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn't save this label — try again.")).toBeTruthy();
    expect(screen.getByPlaceholderText("Label name")).toBeTruthy();
  });

  it("refuses to save offline", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    await userEvent.type(screen.getByPlaceholderText("Label name"), "Garden");
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/You're offline/)).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });
});

describe("LabelsView delete (#552)", () => {
  it("asks with the usage count from the server, then deletes and refetches tasks and series", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Delete Work" }));
    const confirm = await screen.findByText("Remove from 2 tasks?");
    expect(api.calls.some((c) => c.path === "/api/v1/labels/l1/usage")).toBe(true);

    await userEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText("Work")).toBeNull());
    expect(api.writes()).toEqual(["DELETE /api/v1/labels/l1"]);
    expect(cachedLabels().map((label) => label.id)).toEqual(["l2"]);
    // The page shows the tasks (counts), so they are refetched at once; series only go stale.
    await waitFor(() =>
      expect(api.calls.some((c) => c.method === "GET" && c.path === "/api/v1/tasks")).toBe(true),
    );
    expect(client.getQueryState(queryKeys.series)?.isInvalidated).toBe(true);
  });

  it("keeps the label and shows the error when the delete fails", async () => {
    setup();
    api.failNext("DELETE");
    await userEvent.click(screen.getByRole("button", { name: "Delete Home" }));
    await userEvent.click(await screen.findByText("Remove from 1 task?"));
    expect(await screen.findByText("Couldn't delete this label — try again.")).toBeTruthy();
    expect(screen.getByText("Home")).toBeTruthy();
  });
});

describe("LabelsView errors and double clicks (#564)", () => {
  it("shows the API's own reason when the server refuses a label", async () => {
    setup();
    api.failNext("POST", { status: 403, code: "forbidden", message: "Read-only key." });
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    await userEvent.type(screen.getByPlaceholderText("Label name"), "Garden");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Read-only key.")).toBeTruthy();
  });

  it("asks for the task count once when Delete is clicked twice", async () => {
    setup();
    const button = screen.getByRole("button", { name: "Delete Work" });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText("Remove from 2 tasks?");
    expect(api.calls.filter((c) => c.path === "/api/v1/labels/l1/usage")).toHaveLength(1);
    expect(api.writes()).toEqual([]);
  });

  it("doesn't block the other labels while one count is still loading", async () => {
    setup();
    const real = api.fetch;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
      path === "/api/v1/labels/l1/usage" ? new Promise(() => {}) : real(path, init),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete Work" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Home" }));
    expect(await screen.findByText("Remove from 1 task?")).toBeTruthy();
  });

  it("ignores a count that arrives after another label's Delete was clicked", async () => {
    setup();
    const real = api.fetch;
    let answerWork!: () => void;
    const late = new Promise<void>((resolve) => (answerWork = resolve));
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/labels/l1/usage") await late;
      return real(path, init);
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete Work" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Home" }));
    await screen.findByText("Remove from 1 task?");
    answerWork();
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/api/v1/labels/l1/usage")).toBe(true),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByText("Remove from 1 task?")).toBeTruthy();
    expect(screen.queryByText("Remove from 2 tasks?")).toBeNull();
  });

  it("loads the labels again after a timed-out save", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    await userEvent.type(screen.getByPlaceholderText("Label name"), "Garden");
    api.timeOutNext("POST");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Check whether your change was saved/)).toBeTruthy();
    await waitFor(() => expect(cachedLabels().map((l) => l.name)).toContain("Garden"));
  });
});

describe("LabelsView length limit (#656)", () => {
  const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

  it("shows the limit at 100 characters and doesn't save more", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    const field = screen.getByPlaceholderText("Label name");
    fireEvent.change(field, { target: { value: "x".repeat(100) } });
    expect(screen.getByText(/At most 100 characters for a label name/)).toBeTruthy();
    expect(save().disabled).toBe(false);
    fireEvent.change(field, { target: { value: "x".repeat(101) } });
    expect(screen.getByRole("alert").textContent).toContain("At most 100 characters");
    expect(field.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(save().disabled).toBe(true);
  });

  it("sends a name within the limit even if it is as loaded", async () => {
    api.labels = [makeLabel({ id: "l1", name: "Garden" })];
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit Garden" }));
    await userEvent.click(save());
    await waitFor(() => expect(api.writes()).toEqual(["PATCH /api/v1/labels/l1"]));
    expect(api.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ name: "Garden" });
  });

  it("recolors a label with a stored longer name without sending the name", async () => {
    const name = "x".repeat(101);
    api.labels = [makeLabel({ id: "l1", name })];
    setup();
    await userEvent.click(screen.getByRole("button", { name: `Edit ${name}` }));
    await userEvent.click(save());
    await waitFor(() => expect(api.writes()).toEqual(["PATCH /api/v1/labels/l1"]));
    expect(api.calls.find((c) => c.method === "PATCH")?.body).not.toHaveProperty("name");
  });
});

describe("LabelsView with pasted control characters (#665)", () => {
  const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  const type = (value: string) =>
    fireEvent.change(screen.getByPlaceholderText("Label name"), { target: { value } });

  it("saves the name without them and finds a clash", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /New label/ }));
    type("\u0001 ");
    expect(save().disabled).toBe(true);
    type("Wo\u0001rk");
    await userEvent.click(save());
    expect(screen.getByText("A label named “Work” already exists.")).toBeTruthy();
    type("\u0001 Gar\u0002den");
    await userEvent.click(save());
    await waitFor(() => expect(api.writes()).toEqual(["POST /api/v1/labels"]));
    expect(api.calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "Garden" });
  });
});
