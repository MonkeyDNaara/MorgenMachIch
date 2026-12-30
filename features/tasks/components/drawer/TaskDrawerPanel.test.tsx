// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import TaskDrawerPanel from "@/features/tasks/components/drawer/TaskDrawerPanel";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

let api: FakeApi;
let client: QueryClient;
let onClose: ReturnType<typeof vi.fn<() => void>>;
let onDelete: ReturnType<typeof vi.fn<(task: Task) => void>>;
const cached = () => client.getQueryData<Task[]>(queryKeys.tasks) ?? [];

beforeEach(() => {
  api = createFakeApi({ tasks: [makeTask({ id: "a", title: "Call mom" })] });
  vi.stubGlobal("fetch", api.fetch);
  onClose = vi.fn<() => void>();
  onDelete = vi.fn<(task: Task) => void>();
  onlineManager.setOnline(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

/** Renders the edit form with its own wrapper and keeps the query client for assertions. */
function setup(id = "a") {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  render(<TaskDrawerPanel taskId={id} onClose={onClose} onDelete={onDelete} />, {
    wrapper: wrapper.Wrapper,
  });
}

async function rename(to: string) {
  const title = await screen.findByDisplayValue("Call mom");
  await userEvent.clear(title);
  await userEvent.type(title, to);
}

describe("TaskDrawerPanel on the API (#550)", () => {
  it("saves with a pending state, then closes and shows the saved task in the list", async () => {
    setup();
    await rename("Call dad");
    const gate = api.hold();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    gate.release();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ title: "Call dad" });
    expect(cached()[0].title).toBe("Call dad");
  });

  it("keeps the drawer open with the reason when the server refuses", async () => {
    setup();
    await rename("Call dad");
    api.failNext("PATCH", { status: 422, code: "validation", message: "Invalid task" });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid task");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByDisplayValue("Call dad")).toBeTruthy();
  });

  it("shows the API's reason for a 403 and the generic text for a server error (#554)", async () => {
    setup();
    await rename("Call dad");
    api.failNext("PATCH", { status: 403, code: "forbidden", message: "Label l9 is not yours." });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Label l9 is not yours.");

    api.failNext("PATCH", { status: 500 });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Couldn't save this task"),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says it is offline and sends nothing", async () => {
    setup();
    await rename("Call dad");
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You're offline");
    expect(api.writes()).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks before deleting: the first click changes nothing, the second hands the task over (#625)", async () => {
    setup();
    await screen.findByDisplayValue("Call mom");
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Really delete?" })).toBeTruthy();
    expect(onDelete).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Really delete?" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "a", title: "Call mom" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the focus on the delete button, so Enter twice deletes (#625)", async () => {
    setup();
    await screen.findByDisplayValue("Call mom");
    screen.getByRole("button", { name: "Delete" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Really delete?" }));
    expect(onDelete).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("takes the question back after 3 seconds; the next click asks again (#625)", async () => {
    setup();
    await screen.findByDisplayValue("Call mom");
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      act(() => vi.advanceTimersByTime(2999));
      expect(screen.getByRole("button", { name: "Really delete?" })).toBeTruthy();
      act(() => vi.advanceTimersByTime(1));
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      expect(screen.getByRole("button", { name: "Really delete?" })).toBeTruthy();
      expect(onDelete).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so when the task isn't there", async () => {
    setup("gone");
    expect(await screen.findByText(/couldn't be found/)).toBeTruthy();
  });

  it("creating a task before the list is loaded leaves no one-task list behind (#550 review)", async () => {
    const wrapper = apiWrapper(api);
    client = wrapper.client;
    client.removeQueries({ queryKey: queryKeys.tasks });
    const gate = api.hold();
    render(<TaskDrawerPanel taskId={null} onClose={onClose} onDelete={onDelete} />, {
      wrapper: wrapper.Wrapper,
    });
    await userEvent.type(screen.getByLabelText("Title"), "New one");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    gate.release();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const list = client.getQueryData<Task[]>(queryKeys.tasks);
    expect(list === undefined || list.length === 2).toBe(true);
  });

  it("looks the task up on the server once before saying it isn't there (#550 review)", async () => {
    const wrapper = apiWrapper(api); // the cached list doesn't have it yet
    client = wrapper.client;
    api.tasks = [...api.tasks, makeTask({ id: "fresh", title: "Made elsewhere" })];
    render(<TaskDrawerPanel taskId="fresh" onClose={onClose} onDelete={onDelete} />, {
      wrapper: wrapper.Wrapper,
    });
    expect(await screen.findByDisplayValue("Made elsewhere")).toBeTruthy();
  });
});

describe("TaskDrawerPanel with an old list (#564)", () => {
  it("shows a change from another device instead of the cached task", async () => {
    const wrapper = apiWrapper(api);
    client = wrapper.client;
    client.setQueryData(queryKeys.tasks, api.tasks, { updatedAt: Date.now() - 60_000 });
    api.tasks = [{ ...api.tasks[0], title: "Call grandma" }];
    render(<TaskDrawerPanel taskId="a" onClose={onClose} onDelete={onDelete} />, {
      wrapper: wrapper.Wrapper,
    });
    expect(await screen.findByDisplayValue("Call grandma")).toBeTruthy();
  });
});

describe("TaskDrawerPanel new #tags (#564)", () => {
  it("shows the API's own reason when a new #tag is refused", async () => {
    api.failNext(
      "POST",
      { status: 422, code: "validation", message: "You already have 200 labels." },
      "/labels/ensure",
    );
    const wrapper = apiWrapper(api);
    render(<TaskDrawerPanel taskId={null} onClose={onClose} onDelete={onDelete} />, {
      wrapper: wrapper.Wrapper,
    });
    await userEvent.type(screen.getByLabelText("Title"), "Plan trip #travel");
    await userEvent.click(screen.getByRole("button", { name: /apply/i }));
    expect(await screen.findByText("You already have 200 labels.")).toBeTruthy();
  });
});

describe("TaskDrawerPanel after a timeout (#564)", () => {
  it("shows the task the server saved anyway and keeps the drawer open", async () => {
    const wrapper = apiWrapper(api);
    client = wrapper.client;
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(<TaskDrawerPanel taskId={null} onClose={onClose} onDelete={onDelete} />, {
      wrapper: wrapper.Wrapper,
    });
    await userEvent.type(screen.getByLabelText("Title"), "New one");
    api.timeOutNext("POST");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Check whether your change/);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.tasks });
    expect(onClose).not.toHaveBeenCalled();
  });
});
