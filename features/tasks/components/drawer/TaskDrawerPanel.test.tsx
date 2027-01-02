// @vitest-environment jsdom
import { useState, type ComponentProps } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import TaskDrawerPanel from "@/features/tasks/components/drawer/TaskDrawerPanel";
import SideDrawer from "@/components/ui/SideDrawer";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeLabel, makeTask } from "@/lib/test/factories";
import { stubModalDialogs } from "@/lib/test/modalDialogs";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
// Outside the app router next/link ignores clicks; this one asks `onNavigate` like the real one.
vi.mock("next/link", () => ({
  default: ({
    onNavigate,
    ...props
  }: ComponentProps<"a"> & { onNavigate?: (event: { preventDefault: () => void }) => void }) => (
    <a
      {...props}
      onClick={(event) => {
        event.preventDefault();
        onNavigate?.({ preventDefault: () => {} });
      }}
    />
  ),
}));

beforeAll(stubModalDialogs);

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
  push.mockClear();
  closes = false;
  onlineManager.setOnline(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

/** The form inside its drawer. After `onClose` the form stays, so the tests can look at it. */
function Drawer({ taskId }: { taskId: string | null }) {
  const [open, setOpen] = useState(true);
  const close = () => {
    onClose();
    if (closes) setOpen(false);
  };
  return (
    <SideDrawer open={open} onClose={close} label="Task" initialFocus="dialog">
      <TaskDrawerPanel taskId={taskId} onClose={close} onDelete={onDelete} />
    </SideDrawer>
  );
}
/** Set by a test that needs the drawer to really close. */
let closes = false;

const inDrawer = (taskId: string | null) => <Drawer taskId={taskId} />;

/** Renders the form with its own wrapper and keeps the query client for assertions. */
function setup(id: string | null = "a") {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  render(inDrawer(id), {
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
    render(inDrawer(null), {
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
    render(inDrawer("fresh"), {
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
    render(inDrawer("a"), {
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
    render(inDrawer(null), {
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
    render(inDrawer(null), {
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

describe("TaskDrawerPanel with unsaved changes (#626)", () => {
  const question = () => screen.queryByRole("dialog", { name: "Discard changes?" });
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("closes without a question when nothing changed", async () => {
    setup();
    await screen.findByDisplayValue("Call mom");
    await click("Cancel");
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["Cancel", "Close"])("asks on %s after a change and keeps it", async (button) => {
    setup();
    await rename("Call dad");
    await click(button);
    expect(question()).toBeTruthy();
    await click("Keep editing");
    expect(screen.getByDisplayValue("Call dad")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await click(button);
    await click("Discard");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.writes()).toEqual([]);
    expect(cached()[0].title).toBe("Call mom");
  });

  it("closes without a question when the changes were taken back", async () => {
    setup();
    await rename("Call dad");
    const title = screen.getByDisplayValue("Call dad");
    await userEvent.clear(title);
    await userEvent.type(title, "Call mom");
    await userEvent.click(screen.getByRole("switch", { name: "All day" }));
    await userEvent.click(screen.getByRole("switch", { name: "All day" }));
    await click("Cancel");
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks for a new task once something was typed", async () => {
    setup(null);
    await userEvent.type(screen.getByLabelText("Title"), "New one");
    await click("Cancel");
    expect(question()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("saves without a question", async () => {
    setup();
    await rename("Call dad");
    await click("Save");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(question()).toBeNull();
  });

  it("deletes without a second question", async () => {
    setup();
    await rename("Call dad");
    await click("Delete");
    await click("Really delete?");
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });

  it("closes the drawer for the labels page, after the question if something changed", async () => {
    closes = true;
    setup();
    await rename("Call dad");
    await userEvent.click(await screen.findByRole("link", { name: "create one" }));
    expect(question()).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    await click("Discard");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/labels");
  });

  it("doesn't count a label dropped and picked again", async () => {
    api = createFakeApi({
      tasks: [makeTask({ id: "a", title: "Call mom", labelIds: ["l1", "l2"] })],
      labels: [makeLabel({ id: "l1", name: "Home" }), makeLabel({ id: "l2", name: "Work" })],
    });
    vi.stubGlobal("fetch", api.fetch);
    setup();
    await screen.findByDisplayValue("Call mom");
    await userEvent.click(await screen.findByRole("button", { name: "Home" }));
    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    await click("Cancel");
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("TaskDrawerPanel length limit (#656)", () => {
  const long = "x".repeat(501);
  const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  const patchBody = () => api.calls.find((c) => c.method === "PATCH")?.body;

  it.each([
    ["a new task", null],
    ["an existing task", "a"],
  ])("shows the limit for the title of %s and doesn't save above it", async (_name, id) => {
    setup(id);
    const title = await screen.findByLabelText("Title");
    fireEvent.change(title, { target: { value: "x".repeat(500) } });
    expect(screen.getByText(/At most 500 characters for a title/)).toBeTruthy();
    expect(save().disabled).toBe(false);
    fireEvent.change(title, { target: { value: long } });
    expect(screen.getByRole("alert").textContent).toContain("At most 500 characters for a title");
    expect(title.getAttribute("aria-invalid")).toBe("true");
    expect(save().disabled).toBe(true);
  });

  it("doesn't add or save a longer subtask", async () => {
    api.tasks = [makeTask({ id: "a", subtasks: [{ id: "s", title: "Short", done: false }] })];
    setup();
    fireEvent.change(await screen.findByPlaceholderText("Add a subtask…"), {
      target: { value: long },
    });
    const add = screen.getByRole("button", { name: "Add subtask" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(save().disabled).toBe(false);
    fireEvent.change(screen.getByDisplayValue("Short"), { target: { value: long } });
    expect(screen.getAllByText(/At most 500 characters for a subtask/)).toHaveLength(2);
    expect(save().disabled).toBe(true);
  });

  it("saves other changes of a task with stored longer texts, without sending them", async () => {
    const subtasks = [{ id: "s", title: long, done: false }];
    api.tasks = [makeTask({ id: "a", title: long, subtasks })];
    setup();
    fireEvent.change(await screen.findByPlaceholderText(/Add notes/), {
      target: { value: "New" },
    });
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({ notes: "New" });
    expect(patchBody()).not.toHaveProperty("title");
    expect(patchBody()).not.toHaveProperty("subtasks");
  });

  // The server can hold another text by now: a save that timed out may have gone through.
  it("sends texts within the limit even if they are as loaded", async () => {
    const subtasks = [{ id: "s", title: "Short", done: false }];
    api.tasks = [makeTask({ id: "a", title: "Call mom", subtasks })];
    setup();
    await screen.findByDisplayValue("Call mom");
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({ title: "Call mom", subtasks });
  });

  it("sends changed subtasks", async () => {
    api.tasks = [makeTask({ id: "a", subtasks: [{ id: "s", title: "Short", done: false }] })];
    setup();
    fireEvent.change(await screen.findByDisplayValue("Short"), { target: { value: "Other" } });
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({ subtasks: [{ id: "s", title: "Other", done: false }] });
  });
});

describe("TaskDrawerPanel Apply above a limit (#656)", () => {
  it.each([
    ["title", 500, (n: number) => `${"x".repeat(n)} !high`],
    ["new label", 100, (n: number) => `Trip #${"x".repeat(n)}`],
  ])("applies a %s up to the limit only", async (_name, max, text) => {
    setup(null);
    const title = screen.getByLabelText("Title");
    const apply = () => screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    fireEvent.change(title, { target: { value: text(max) } });
    expect(apply().disabled).toBe(false);
    fireEvent.change(title, { target: { value: text(max + 1) } });
    expect(apply().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain(`At most ${max} characters`);
  });
});

describe("TaskDrawerPanel limits for screen readers (#656)", () => {
  it("links each hint to its field", async () => {
    api.tasks = [makeTask({ id: "a", subtasks: [{ id: "s", title: "Short", done: false }] })];
    setup();
    const hintOf = (field: HTMLElement) =>
      document.getElementById(field.getAttribute("aria-describedby")!)?.textContent;
    const fields = [
      await screen.findByLabelText("Title"),
      screen.getByDisplayValue("Short"),
      screen.getByPlaceholderText("Add a subtask…"),
    ];
    for (const field of fields) {
      fireEvent.change(field, { target: { value: "x".repeat(501) } });
      expect(hintOf(field)).toContain("At most 500 characters");
    }
  });
});

describe("TaskDrawerPanel with pasted control characters (#665)", () => {
  const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  const change = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  const bodyOf = (method: string) => api.calls.find((c) => c.method === method)?.body;

  it.each([
    ["a new task", null, "POST"],
    ["an existing task", "a", "PATCH"],
  ])("saves %s without them", async (_name, id, method) => {
    setup(id);
    change(await screen.findByLabelText("Title"), "\u0001 Buy\u0002 milk");
    change(screen.getByPlaceholderText(/Add notes/), "one\u0003\n\ttwo\u0004");
    change(screen.getByPlaceholderText("Add a subtask…"), "\u0005 Oat");
    await userEvent.click(screen.getByRole("button", { name: "Add subtask" }));
    change(screen.getByDisplayValue("Oat"), "Oa\u0006ts");
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(bodyOf(method)).toMatchObject({
      title: "Buy milk",
      notes: "one\n\ttwo",
      subtasks: [{ title: "Oats" }],
    });
  });

  it("takes a text of nothing else as empty", async () => {
    setup();
    change(await screen.findByLabelText("Title"), "\u0001 ");
    expect(save().disabled).toBe(true);
    change(screen.getByLabelText("Title"), "Call mom");
    change(screen.getByPlaceholderText(/Add notes/), "\u0001");
    change(screen.getByPlaceholderText("Add a subtask…"), "\u0001 ");
    expect(
      (screen.getByRole("button", { name: "Add subtask" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(bodyOf("PATCH")).toMatchObject({ notes: "" });
  });

  it("doesn't count them for the limits", async () => {
    setup();
    change(await screen.findByLabelText("Title"), `${"x".repeat(500)}\u0001`);
    expect(screen.getByText(/now 500/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save().disabled).toBe(false);
  });
});
