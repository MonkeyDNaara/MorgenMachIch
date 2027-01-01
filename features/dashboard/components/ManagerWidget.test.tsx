// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DashboardView from "@/features/dashboard/components/DashboardView";
import { localDate, localIso, makeEntry, makeNote, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import type { Task } from "@/lib/types";
import type { DashboardEntry } from "@/lib/types/dashboard";

const openTaskDrawer = vi.fn();
vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: localDate(2026, 10, 9, 10) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  openTaskDrawer.mockReset();
});

const uuid = () => crypto.randomUUID();

function show(seed: { tasks?: Task[]; entries?: DashboardEntry[] }, showManager = true) {
  const api = createFakeApi(seed);
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  const view = render(<DashboardView showManager={showManager} />, { wrapper: Wrapper });
  return { api, ...view };
}
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const findButton = (name: RegExp | string) => screen.findByRole("button", { name });
const card = () => screen.getByRole("region", { name: "Manager" });

describe("Manager widget (#427)", () => {
  it("adds a suggested task exactly once, says so and offers Undo", async () => {
    const { api } = show({ entries: [makeEntry({ title: "Plan trip" }), makeEntry()] });
    await userEvent.dblClick(await findButton("Add task: Plan trip"));

    const undo = await findButton("Undo: Plan trip");
    expect(api.tasks.map((task) => task.title)).toEqual(["Plan trip"]);
    expect(api.writes()).toHaveLength(1);
    expect(screen.getByText("Added to your Backlog: Plan trip").getAttribute("role")).toBe(
      "status",
    );
    expect(document.activeElement).toBe(undo);

    await userEvent.click(undo);
    expect(document.activeElement).toBe(await findButton("Add task: Plan trip"));
    expect(api.tasks).toEqual([]);
  });

  it("ignores the second half of a double click when the server was fast", async () => {
    const { api } = show({ entries: [makeEntry({ title: "Plan trip" })] });
    const user = userEvent.setup();
    await user.click(await findButton(/^Add task/));
    const undo = await findButton(/^Undo/);
    undo.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    expect(api.writes()).toHaveLength(1);
  });

  it("completes only the confirmed task, by keyboard too", async () => {
    const tasks = ["Write docs", "Fix bug"].map((title) => makeTask({ id: uuid(), title }));
    const entries = tasks.map((task) =>
      makeEntry({ kind: "waiting", action: "confirm_done", taskId: task.id, title: "Old name" }),
    );
    const { api } = show({ tasks, entries });
    (await findButton("Done: Fix bug")).focus();
    await userEvent.keyboard("{Enter}");

    await findButton("Undo: Fix bug");
    expect(api.tasks.map((task) => task.status)).toEqual(["open", "done"]);
    expect(button("Done: Write docs")).toBeTruthy();
  });

  it("reopens a completed task, and only that one, with Undo", async () => {
    const tasks = [
      makeTask({ id: uuid(), title: "Write docs" }),
      makeTask({ id: uuid(), title: "Old one", status: "done" }),
    ];
    const entry = makeEntry({ kind: "waiting", action: "confirm_done", taskId: tasks[0].id });
    const { api } = show({ tasks, entries: [entry] });
    await userEvent.click(await findButton("Done: Write docs"));
    await userEvent.click(await findButton("Undo: Write docs"));
    expect(await findButton("Done: Write docs")).toBeTruthy();
    expect(api.tasks.map((task) => task.status)).toEqual(["open", "done"]);
  });

  it.each([
    { kind: "suggestion", action: "move_to_today", label: "Do today", after: "Moved to today" },
    { kind: "waiting", action: "confirm_check", label: "Checked", after: "Checked" },
  ] as const)("accepts with '$label'", async ({ kind, action, label, after }) => {
    const task = makeTask({ id: uuid(), title: "Sort list" });
    const taskId = action === "move_to_today" ? task.id : null;
    const entry = makeEntry({ kind, action, taskId, title: "Sort list" });
    const { api } = show({ tasks: [task], entries: [entry] });
    await userEvent.click(await findButton(`${label}: Sort list`));
    await findButton("Undo: Sort list");
    expect(within(card()).getByText(after)).toBeTruthy();
    expect(api.calls.find((call) => call.method === "POST")?.body).toEqual({ decision: "accept" });
  });

  it("'Not yet' puts the item away and leaves the task open", async () => {
    const task = makeTask({ id: uuid(), title: "Write docs" });
    const entry = makeEntry({ kind: "waiting", action: "confirm_done", taskId: task.id });
    const { api } = show({ tasks: [task], entries: [entry] });
    await userEvent.click(await findButton("Not yet: Write docs"));

    await findButton("Undo: Write docs");
    expect(api.calls.find((call) => call.method === "POST")?.body).toEqual({ decision: "dismiss" });
    expect(api.tasks[0].status).toBe("open");
  });

  it.each([
    { status: 409, code: "conflict", message: "The task is no longer open.", shown: /no longer/ },
    { status: 404, code: "not_found", message: "x", shown: /changed in the meantime/ },
    { status: 500, code: "internal", message: "Something went wrong.", shown: /went wrong/ },
  ])("keeps the item and shows an error when saving fails: $status", async (failure) => {
    const { api } = show({ entries: [makeEntry({ title: "Plan trip" })] });
    await findButton("Add task: Plan trip");
    api.failNext("POST", failure);
    await userEvent.click(button("Add task: Plan trip"));

    expect(await screen.findByText(failure.shown)).toBeTruthy();
    expect(button("Add task: Plan trip")).toBeTruthy();
    expect(api.tasks).toEqual([]);
  });

  it("says which notes a new task takes over (#646)", async () => {
    show({
      entries: [
        makeEntry({ title: "Plan trip", body: "Ask for dates" }),
        makeEntry({ kind: "waiting", action: "confirm_check", body: "How to check" }),
      ],
    });
    const label = async (text: string) =>
      (await screen.findByText(text)).closest("details")?.querySelector("summary")?.textContent;
    expect(await label("Ask for dates")).toBe("Notes, added to the task");
    expect(await label("How to check")).toBe("Details");
  });

  it("shows HTML in an entry as text", async () => {
    const evil = "<script>alert(1)</script><img src=x onerror=alert(1)>";
    const check = { kind: "waiting", action: "confirm_check" } as const;
    show({ entries: [makeEntry({ ...check, title: evil, reason: evil, body: evil })] });
    await findButton(/^Checked/);
    expect(card().querySelector("script, img")).toBeNull();
    expect(within(card()).getAllByText(evil)).toHaveLength(3);
  });

  it("is not there for anyone else and asks for nothing", async () => {
    const { api } = show({ entries: [makeEntry()] }, false);
    await screen.findByRole("region", { name: "Important" });
    expect(screen.queryByRole("region", { name: "Manager" })).toBeNull();
    expect(api.calls.filter((call) => call.path.includes("dashboard"))).toEqual([]);
  });

  it("asks for yesterday and today, and shows when the list was written", async () => {
    const { api } = show({ entries: [makeEntry()] });
    expect(await screen.findByText("Updated 08:12")).toBeTruthy();
    expect(
      api.calls.some((c) => c.path === "/api/v1/dashboard?from=2026-10-08&to=2026-10-09"),
    ).toBe(true);
  });

  it("lists five and opens the rest", async () => {
    const entries = Array.from({ length: 7 }, (_, i) =>
      makeEntry({ kind: "waiting", action: "confirm_check", title: `Check ${i}` }),
    );
    show({ entries });
    await userEvent.click(await findButton("Show all 7"));
    expect(screen.getAllByRole("button", { name: /^Checked/ })).toHaveLength(7);
    await userEvent.click(button("Show fewer"));
    expect(screen.getAllByRole("button", { name: /^Checked/ })).toHaveLength(5);
  });

  it("opens the task from its title", async () => {
    const task = makeTask({ id: uuid(), title: "Write docs" });
    show({ tasks: [task], entries: [makeEntry({ action: "move_to_today", taskId: task.id })] });
    await userEvent.click(await findButton("Write docs"));
    expect(openTaskDrawer).toHaveBeenCalledWith(task.id);
  });

  it("has an empty state, and an error state that leaves the other cards alone", async () => {
    show({});
    expect(await screen.findByText("Nothing to decide.")).toBeTruthy();
    cleanup();

    const api = createFakeApi({ entries: [makeEntry()] });
    api.failNext("GET", { status: 403, code: "forbidden", message: "No access." }, "dashboard");
    vi.stubGlobal("fetch", api.fetch);
    render(<DashboardView showManager />, { wrapper: apiWrapper(api).Wrapper });
    expect(await screen.findByText("No access.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Yesterday" })).toBeTruthy();
    await userEvent.click(button("Try again"));
    expect(await findButton(/^Add task/)).toBeTruthy();
  });
});

describe("agent entries in the other cards (#427)", () => {
  it("shows yesterday's review and today's important entries, which can be dismissed", async () => {
    const entries = [
      makeNote({ kind: "review", source: "improvement", date: "2026-10-08", body: "Good day." }),
      makeNote({ kind: "important", date: "2026-10-09", title: "Passport", body: "Expires." }),
      makeNote({ kind: "important", date: "2026-10-08", body: "Old news" }),
    ];
    const dueDate = localIso(2026, 10, 9, 15);
    const tasks = [makeTask({ title: "Call bank", priority: "high", dueDate })];
    const { api } = show({ tasks, entries });
    expect(await screen.findByText("Good day.")).toBeTruthy();
    expect(screen.queryByText("Old news")).toBeNull();

    (await findButton("Dismiss: Passport")).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByText("Passport")).toBeNull());
    expect(api.writes()).toEqual([`DELETE /api/v1/dashboard/entries/${entries[1].id}`]);
    expect(screen.getByText("Removed from Important.")).toBeTruthy();
    expect(document.activeElement?.textContent).toContain("Call bank");
  });

  it("keeps an important entry when dismissing fails", async () => {
    const entry = makeNote({ kind: "important", date: "2026-10-09", title: "Passport" });
    const { api } = show({ entries: [entry] });
    await findButton("Dismiss: Passport");
    api.failNext("DELETE", { message: "Something went wrong." });
    await userEvent.click(button("Dismiss: Passport"));
    expect(await screen.findByText("Something went wrong.")).toBeTruthy();
    expect(button("Dismiss: Passport")).toBeTruthy();
  });

  it("never lets agent entries push out the tasks", async () => {
    const entries = Array.from({ length: 6 }, (_, i) =>
      makeNote({ kind: "important", date: "2026-10-09", title: `Note ${i}` }),
    );
    const dueDate = localIso(2026, 10, 9, 15);
    show({ tasks: [makeTask({ title: "Call bank", priority: "high", dueDate })], entries });
    expect(await screen.findAllByRole("button", { name: /^Dismiss: Note/ })).toHaveLength(3);
    expect(button(/Call bank/)).toBeTruthy();
    expect(screen.getByText("+ 3 more")).toBeTruthy();
  });
});
