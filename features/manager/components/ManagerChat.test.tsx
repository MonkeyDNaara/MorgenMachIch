// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DashboardView from "@/features/dashboard/components/DashboardView";
import { localDate, localIso, makeEntry } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, endRun, type FakeApi } from "@/lib/test/fakeApi";
import { stubModalDialogs } from "@/lib/test/modalDialogs";
import type { ManagerRun } from "@/lib/types/manager";

vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

beforeAll(stubModalDialogs);
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: localDate(2026, 10, 9, 10) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function show(change: (api: FakeApi) => void = () => {}, showManagerChat = true) {
  const api = createFakeApi({ entries: [makeEntry({ title: "Plan trip" })] });
  change(api);
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  render(<DashboardView showManager showManagerChat={showManagerChat} />, { wrapper: Wrapper });
  return api;
}
const button = (name: string) => screen.getByRole("button", { name });
const drawer = () => screen.getByRole("dialog", { name: "Chat with the Manager" });
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Message to the Manager");
const openChat = async () => {
  await user.click(await screen.findByRole("button", { name: "Open chat" }));
  return drawer();
};
const asks = (api: FakeApi) => api.calls.filter((call) => call.path.startsWith("/api/manager"));
const answered = (text: string, answer: string): ManagerRun => ({
  id: crypto.randomUUID(),
  text,
  answer,
  status: "answered",
  startedAt: localIso(2026, 10, 9, 9),
  finishedAt: localIso(2026, 10, 9, 9, 1),
});

describe("Manager chat (#632)", () => {
  it("sends with Enter, counts the seconds and shows the answer", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    expect(document.activeElement).toBe(field());
    await user.type(field(), "Hi{Shift>}{Enter}{/Shift}there{Enter}");

    expect(await screen.findByText(/^Working/)).toBeTruthy();
    expect(field().value).toBe("");
    expect(api.manager.runs[0].text).toBe("Hi\nthere");
    await pass(5_000);
    expect(screen.getByText(/^\d+ s$/).textContent).not.toBe("0 s");

    const taskCalls = () => api.calls.filter((call) => call.path === "/api/v1/tasks").length;
    const before = taskCalls();
    endRun(api.manager, { status: "answered", answer: "Two **tasks**." });
    await pass(2_500);
    expect((await screen.findByText("tasks")).tagName).toBe("STRONG");
    expect(screen.getByText("The Manager has answered.").getAttribute("role")).toBe("status");
    // It may have created tasks.
    expect(taskCalls()).toBe(before + 1);
    const polls = asks(api).length;
    await pass(20_000);
    expect(asks(api).length).toBe(polls);
  });

  it("sends nothing while a run is going on, but keeps what is typed", async () => {
    const api = show();
    await openChat();
    await user.click(button("What's due?"));
    await screen.findByText(/^Working/);
    await user.type(field(), "And then?{Enter}");
    await user.click(button("Next step?"));
    await user.click(button("New conversation"));
    expect(screen.queryByRole("button", { name: "Start new" })).toBeNull();
    await user.click(button("Send"));
    expect(api.writes()).toEqual(["POST /api/manager/messages"]);
    expect(api.manager.runs.map((run) => run.text)).toEqual(["Was steht an?"]);
    expect(field().value).toBe("And then?");
  });

  it("cancels a run and hands the focus to the text field", async () => {
    const api = show();
    await openChat();
    await user.click(button("Next step?"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    const copies = await screen.findAllByText("You cancelled this message.");
    expect(copies.some((copy) => copy.getAttribute("role") === "status")).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(api.writes()).toContain(`DELETE /api/manager/runs/${api.manager.runs[0].id}`);
  });

  it("goes on while the drawer is closed; the answer waits there", async () => {
    const api = show();
    await openChat();
    await user.click(button("What's due?"));
    await screen.findByText(/^Working/);
    await user.type(field(), "Draft");
    await user.click(button("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.manager.runs[0].status).toBe("running");

    await openChat();
    expect(await screen.findByText(/^Working/)).toBeTruthy();
    expect(field().value).toBe("Draft");
    await user.click(button("Close"));
    endRun(api.manager, { status: "answered", answer: "Nothing today." });
    await openChat();
    expect(await screen.findByText("Nothing today.")).toBeTruthy();
    expect(screen.getByText("The Manager has answered.")).toBeTruthy();
  });

  it("offline: says so, keeps the text and the widget's list", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    api.manager.online = false;
    await user.type(field(), "Plan my week{Enter}");

    const alert = await within(drawer()).findByRole("alert");
    expect(alert.textContent).toContain("The Manager is offline. Is the Mac on?");
    expect(field().value).toBe("Plan my week");
    expect(screen.getByText("Plan trip")).toBeTruthy();

    api.manager.online = true;
    await user.click(await within(drawer()).findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(drawer()).queryByRole("alert")).toBeNull());
    await user.click(button("Send"));
    expect(await screen.findByText(/^Working/)).toBeTruthy();
    expect(field().value).toBe("");
  });

  it("doesn't ask for a second try when the message arrived but its answer got lost", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    await user.type(field(), "Add a task");
    api.timeOutNext("POST");
    await user.click(button("Send"));
    expect(await screen.findByText(/^Working/)).toBeTruthy();
    expect(field().value).toBe("");
    expect(within(drawer()).queryByRole("alert")).toBeNull();
  });

  it("keeps the text and shows the other run when another device was faster", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    const startedAt = new Date().toISOString();
    const id = crypto.randomUUID();
    api.manager.runs = [{ id, text: "From the phone", startedAt, status: "running" }];
    await user.type(field(), "Mine{Enter}");
    expect(await screen.findByText("From the phone")).toBeTruthy();
    expect(field().value).toBe("Mine");
    expect(screen.getByText("The Manager is still working.")).toBeTruthy();
  });

  it("shows HTML and links in an answer as text", async () => {
    const evil = '<img src=x onerror="alert(1)"> [click](javascript:alert(1))';
    show((api) => (api.manager.runs = [answered(evil, evil)]));
    const dialog = await openChat();
    expect(await within(dialog).findAllByText(new RegExp("onerror"))).toHaveLength(2);
    expect(dialog.querySelector("img, a, script")).toBeNull();
  });

  it("opens at the newest message, also when an older answer ends with a list", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.textContent.startsWith("You: Newest") ? 500 : 100;
    });
    show(
      (api) => (api.manager.runs = [answered("Old", "- one\n- two"), answered("Newest", "Yes")]),
    );
    await openChat();
    await screen.findByText("Yes");
    expect(screen.getByRole("region", { name: "Conversation" }).scrollTop).toBe(500);
    vi.restoreAllMocks();
  });

  it("starts a new conversation only after a question", async () => {
    const api = show((api) => (api.manager.runs = [answered("Hi", "Hello")]));
    await openChat();
    await screen.findByText("Hello");
    await user.click(button("New conversation"));
    expect(api.writes()).toEqual([]);
    await user.click(button("Start new"));
    expect(await screen.findByText("Ask the Manager.")).toBeTruthy();
    expect(api.manager.runs).toEqual([]);
  });

  it("doesn't announce an old answer on opening", async () => {
    show((api) => (api.manager.runs = [answered("Hi", "Hello")]));
    await openChat();
    await screen.findByText("Hello");
    expect(screen.queryByText("The Manager has answered.")).toBeNull();
  });
});

describe("status line and Suggest again (#632)", () => {
  const status = (kind: "suggestions" | "job-search", hour: number, ok: boolean) => ({
    kind,
    ok,
    startedAt: localIso(2026, 10, 9, hour),
    finishedAt: localIso(2026, 10, 9, hour, 2),
  });

  it("names the last run and a failed one, and takes the time of the lists from it", async () => {
    show((api) => {
      api.entries = [];
      api.manager.status = [status("suggestions", 9, true), status("job-search", 7, false)];
    });
    expect(await screen.findByText(/Last run: Suggestions, 09:02/)).toBeTruthy();
    expect(screen.getByText(/Failed: Job search, 07:02/)).toBeTruthy();
    // Also with two empty lists.
    expect(screen.getByText("Updated 09:02")).toBeTruthy();
  });

  it("offline: the list stays", async () => {
    show((api) => (api.manager.online = false));
    expect(await screen.findByText("The Manager is offline. Is the Mac on?")).toBeTruthy();
    expect(screen.getByText("Plan trip")).toBeTruthy();
  });

  it("makes new suggestions once and shows them when they are there", async () => {
    const api = show((api) => (api.manager.status = [status("suggestions", 9, true)]));
    await screen.findByText(/^Online/);
    await user.click(button("Suggest again"));
    await user.click(button("Suggest again"));
    expect(await screen.findByText(/^Looking for new suggestions/)).toBeTruthy();
    await pass(4_000);
    expect(api.writes()).toEqual(["POST /api/manager/suggestions"]);
    expect(screen.getByText("Plan trip")).toBeTruthy();

    api.entries = [makeEntry({ title: "Water plants" })];
    api.manager.status = [status("suggestions", 10, true)];
    await pass(4_000);
    expect(await screen.findByText("Water plants")).toBeTruthy();
    expect(screen.getByText("The lists are up to date.")).toBeTruthy();
    expect(screen.queryByText("Plan trip")).toBeNull();
  });

  it("says when asking for suggestions failed", async () => {
    const api = show();
    await screen.findByText(/^Online/);
    api.failNext("POST", { status: 502, code: "manager_bad_answer", message: "Unexpected." });
    await user.click(button("Suggest again"));
    expect((await screen.findByText("Unexpected.")).getAttribute("role")).toBe("alert");
  });

  it("asks the Mac nothing while the chat is switched off", async () => {
    const api = show(undefined, false);
    await screen.findByText("Plan trip");
    expect(screen.queryByRole("button", { name: "Open chat" })).toBeNull();
    expect(asks(api)).toEqual([]);
  });

  it("stays when the lists can't be loaded", async () => {
    show((api) => api.failNext("GET", { status: 403, message: "No access." }, "dashboard"));
    expect(await screen.findByText("No access.")).toBeTruthy();
    expect(button("Open chat")).toBeTruthy();
  });
});
