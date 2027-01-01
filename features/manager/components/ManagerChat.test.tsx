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

  it("clears the field also when the drawer was closed before the Mac answered", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    const { release } = api.hold();
    await user.type(field(), "Add a task{Enter}");
    expect(await screen.findByText("Sending…")).toBeTruthy();
    await user.click(button("Close"));

    await openChat();
    expect(field().value).toBe("Add a task");
    await user.click(button("Send"));
    expect(api.writes()).toEqual(["POST /api/manager/messages"]);

    await user.click(button("Close"));
    release();
    await pass(100);
    await openChat();
    expect(await screen.findByText(/^Working/)).toBeTruthy();
    expect(field().value).toBe("");
    expect(api.writes()).toEqual(["POST /api/manager/messages"]);
  });

  it("loads new tasks also when the run ended long after the drawer was closed", async () => {
    const api = show();
    await openChat();
    await user.click(button("What's due?"));
    await screen.findByText(/^Working/);
    await user.click(button("Close"));
    await pass(10 * 60_000);
    endRun(api.manager, { status: "answered", answer: "Added." });
    const taskCalls = () => api.calls.filter((call) => call.path === "/api/v1/tasks").length;
    const before = taskCalls();
    await openChat();
    await screen.findByText("Added.");
    expect(screen.getByText("The Manager has answered.")).toBeTruthy();
    expect(taskCalls()).toBe(before + 1);
  });

  it("doesn't take an old message with the same text for the one that failed", async () => {
    const api = show((api) => (api.manager.online = false));
    await openChat();
    await within(drawer()).findByRole("alert");
    api.manager.online = true;
    const startedAt = new Date().toISOString();
    const other = { id: crypto.randomUUID(), text: "Other", startedAt, status: "running" } as const;
    api.manager.runs = [answered("Was steht an?", "Nothing."), other];
    await user.click(button("What's due?"));
    expect(await screen.findByText("Other")).toBeTruthy();
    expect(within(drawer()).getByRole("alert").textContent).toContain("still working");
  });

  it("says why when cancelling or a new conversation fails", async () => {
    const api = show();
    await openChat();
    await user.click(button("Next step?"));
    await screen.findByText(/^Working/);
    api.failNext("DELETE", { status: 502, message: "Cancel failed." });
    await user.click(button("Cancel"));
    expect(await screen.findByText("Cancel failed.")).toBeTruthy();
    expect(screen.getByText(/^Working/)).toBeTruthy();

    endRun(api.manager, { status: "answered", answer: "Rest." });
    await pass(3_000);
    await user.click(button("New conversation"));
    api.failNext("DELETE", { status: 502 });
    await user.click(button("Start new"));
    expect(await screen.findByText(/^Couldn't start a new conversation/)).toBeTruthy();
    expect(screen.getByText("Rest.")).toBeTruthy();
  });

  it("on a touch screen never opens the keyboard by itself, and Enter is a new line", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    expect(document.activeElement).not.toBe(field());
    await user.type(field(), "One{Enter}two");
    expect(api.writes()).toEqual([]);
    await user.click(button("Send"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await screen.findAllByText("You cancelled this message.");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Conversation" }));
  });

  it("the status line follows when the chat finds the Mac offline or back", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    expect(screen.getByText(/^Online/)).toBeTruthy();
    api.manager.online = false;
    await user.click(button("What's due?"));
    await waitFor(() => expect(screen.queryByText(/^Online/)).toBeNull());
    api.manager.online = true;
    await user.click(await within(drawer()).findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^Online/)).toBeTruthy();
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

  it("opens at the newest message every time, also when an older answer ends with a list", async () => {
    // Like a browser: nothing has a place while the dialog is closed.
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (!this.closest("dialog")?.open) return 0;
      return this.textContent.startsWith("You: Newest") ? 500 : 100;
    });
    show(
      (api) => (api.manager.runs = [answered("Old", "- one\n- two"), answered("Newest", "Yes")]),
    );
    for (let opening = 0; opening < 2; opening++) {
      await openChat();
      await screen.findByText("Yes");
      await pass(100);
      expect(screen.getByRole("region", { name: "Conversation" }).scrollTop).toBe(500);
      await user.click(button("Close"));
    }
    vi.restoreAllMocks();
  });

  it("asks for the conversation at every opening, and only then", async () => {
    const api = show((api) => (api.manager.runs = [answered("Hi", "Hello")]));
    await screen.findByText(/^Online/);
    const loads = () => api.calls.filter((call) => call.path === "/api/manager/messages").length;
    expect(loads()).toBe(0);
    await openChat();
    await screen.findByText("Hello");
    await user.click(button("Close"));
    api.manager.runs = [answered("From the phone", "Yes")];
    await pass(1_000);
    expect(loads()).toBe(1);
    await openChat();
    expect(await screen.findByText("From the phone")).toBeTruthy();
    expect(loads()).toBe(2);
  });

  it("announces an answer only once", async () => {
    const api = show();
    await openChat();
    await user.click(button("What's due?"));
    await screen.findByText(/^Working/);
    endRun(api.manager, { status: "answered", answer: "Nothing." });
    await pass(3_000);
    await screen.findByText("The Manager has answered.");
    await user.click(button("Close"));
    await openChat();
    await screen.findByText("Nothing.");
    expect(screen.queryByText("The Manager has answered.")).toBeNull();
  });

  it("loads again before sending when the last load failed", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    await user.click(button("Close"));
    api.manager.online = false;
    await openChat();
    await within(drawer()).findByRole("alert");
    api.manager.online = true;
    // Sent on the phone in the meantime.
    api.manager.runs = [answered("Plan", "Done.")];
    api.failNext("POST", { status: 502, message: "Unexpected answer." });
    await user.type(field(), "Plan{Enter}");
    expect(await screen.findByText("Unexpected answer.")).toBeTruthy();
    expect(field().value).toBe("Plan");
  });

  it("Try again doesn't forget a message that is still on its way", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    const { release } = api.hold();
    api.failNext("POST", { status: 429, code: "rate_limited", message: "Too many messages." });
    await user.type(field(), "Plan{Enter}");
    await screen.findByText("Sending…");
    // Back from another app: the conversation is loaded again and fails.
    api.manager.online = false;
    await act(async () => void window.dispatchEvent(new Event("visibilitychange")));
    await user.click(await within(drawer()).findByRole("button", { name: "Try again" }));
    await user.click(button("Send"));
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(api.writes()).toEqual(["POST /api/manager/messages"]);
    api.manager.online = true;
    release();
    expect(await screen.findByText("Too many messages.")).toBeTruthy();
  });

  it("asks the Mac nothing when it closes after an offline message", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    api.failNext("POST", { status: 503, code: "manager_offline", message: "Offline." });
    await user.type(field(), "Plan{Enter}");
    await screen.findByText("Offline.");
    await pass(500);
    const before = asks(api).length;
    await user.click(button("Close"));
    await pass(1_000);
    expect(asks(api).length).toBe(before);
  });

  it("forgets that cancelling failed once the run has ended", async () => {
    const api = show();
    await openChat();
    await user.click(button("Next step?"));
    await screen.findByText(/^Working/);
    api.failNext("DELETE", { status: 503, code: "manager_offline", message: "Cancel failed." });
    await user.click(button("Cancel"));
    await screen.findByText("Cancel failed.");
    endRun(api.manager, { status: "answered", answer: "Rest." });
    await pass(3_000);
    await screen.findByText("Rest.");
    expect(within(drawer()).queryByRole("alert")).toBeNull();
  });

  it("says why a message failed while the drawer was closed, once", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    const { release } = api.hold();
    api.failNext("POST", { status: 429, code: "rate_limited", message: "Too many messages." });
    await user.type(field(), "Plan{Enter}");
    await user.click(button("Close"));
    release();
    await pass(100);
    await openChat();
    expect(await screen.findByText("Too many messages.")).toBeTruthy();
    expect(field().value).toBe("Plan");
    await user.click(button("Close"));
    await openChat();
    expect(screen.queryByText("Too many messages.")).toBeNull();
  });

  it("offline during a run: says so, and the answer arrives after Try again", async () => {
    const api = show();
    await openChat();
    await user.click(button("Next step?"));
    await screen.findByText(/^Working/);
    api.manager.online = false;
    await pass(3_000);
    const alert = await within(drawer()).findByRole("alert");
    expect(alert.textContent).toContain("The Manager is offline.");
    expect(screen.getByText(/^Working/)).toBeTruthy();

    api.manager.online = true;
    endRun(api.manager, { status: "answered", answer: "Rest." });
    await user.click(within(drawer()).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Rest.")).toBeTruthy();
    expect(within(drawer()).queryByRole("alert")).toBeNull();
    // The button is gone, the focus stays in the drawer.
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Conversation" }));
  });

  it("keeps the focus in the drawer when the run ends with the focus on Cancel", async () => {
    const api = show();
    await openChat();
    await user.click(button("Next step?"));
    (await screen.findByRole("button", { name: "Cancel" })).focus();
    endRun(api.manager, { status: "answered", answer: "Rest." });
    await pass(3_000);
    await screen.findByText("Rest.");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Conversation" }));
  });

  it("a refused message never passes for an older one with the same text", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    // Sent on the phone since this conversation was loaded.
    const startedAt = new Date().toISOString();
    const other = { id: crypto.randomUUID(), text: "Other", startedAt, status: "running" } as const;
    api.manager.runs = [answered("Plan", "Done."), other];
    await user.type(field(), "Plan{Enter}");
    expect(await screen.findByText("The Manager is still working.")).toBeTruthy();
    expect(field().value).toBe("Plan");

    endRun(api.manager, { status: "answered", answer: "Rest." });
    await pass(3_000);
    await screen.findByText("Rest.");
    expect(screen.queryByText("The Manager is still working.")).toBeNull();
  });

  it("loads the tasks when the lost answer belongs to a run that is already over", async () => {
    const api = show();
    await openChat();
    await screen.findByText("Ask the Manager.");
    const taskCalls = () => api.calls.filter((call) => call.path === "/api/v1/tasks").length;
    const before = taskCalls();
    const real = api.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await real(input, init);
      if (init?.method !== "POST") return response;
      endRun(api.manager, { status: "answered", answer: "Added." });
      throw new TypeError("Failed to fetch");
    });
    await user.type(field(), "Add a task{Enter}");
    expect(await screen.findByText("Added.")).toBeTruthy();
    expect(screen.getByText("The Manager has answered.")).toBeTruthy();
    expect(field().value).toBe("");
    expect(taskCalls()).toBe(before + 1);
  });

  it("loads the tasks when the answer arrives just after closing", async () => {
    const api = show();
    await openChat();
    await user.click(button("What's due?"));
    await screen.findByText(/^Working/);
    await pass(500);
    const taskCalls = () => api.calls.filter((call) => call.path === "/api/v1/tasks").length;
    const before = taskCalls();
    endRun(api.manager, { status: "answered", answer: "Added." });
    const real = api.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (input.includes("/runs/")) await new Promise((resolve) => setTimeout(resolve, 1_000));
      return real(input, init);
    });
    await pass(2_000);
    await user.click(button("Close"));
    await pass(2_000);
    await openChat();
    await screen.findByText("Added.");
    expect(taskCalls()).toBe(before + 1);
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

  it("starts a new conversation as often as asked, without opening the drawer again", async () => {
    const api = show((api) => (api.manager.runs = [answered("Hi", "Hello")]));
    await openChat();
    await screen.findByText("Hello");
    for (const answer of ["First", "Second"]) {
      await user.click(button("New conversation"));
      await user.click(button("Start new"));
      await screen.findByText("Ask the Manager.");
      await user.click(button("What's due?"));
      await screen.findByText(/^Working/);
      endRun(api.manager, { status: "answered", answer });
      await pass(3_000);
      expect(await screen.findByText(answer)).toBeTruthy();
    }
    expect(api.manager.runs).toHaveLength(1);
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
    await user.click(button("Looking…"));
    expect(document.activeElement).toBe(button("Looking…"));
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

  it("shows from the click to the end that suggestions are being made (#646)", async () => {
    const api = show((api) => (api.manager.status = [status("suggestions", 9, true)]));
    await screen.findByText(/^Online/);
    await screen.findByText("Plan trip");
    // The name also holds the count: "Suggestions 1".
    const moves = (name: string) =>
      screen.getByRole("region", { name: new RegExp(`^${name}`) }).className;
    expect(moves("Suggestions")).not.toContain("animate");

    await user.click(button("Suggest again"));
    // At once, and still after the run has shown up in the status.
    for (const ms of [0, 4_000]) {
      await pass(ms);
      expect(button("Looking…").getAttribute("aria-disabled")).toBe("true");
      expect(button("Looking…").querySelector(".motion-safe\\:animate-spin")).toBeTruthy();
      expect(moves("Suggestions")).toContain("motion-safe:animate-soft-pulse");
      expect(moves("Waiting for you")).not.toContain("animate");
    }

    api.manager.status = [status("suggestions", 10, false)];
    await pass(4_000);
    expect(button("Suggest again").querySelector("[class*=animate]")).toBeNull();
    expect(moves("Suggestions")).not.toContain("animate");
  });

  it("keeps looking when one status request fails while the run is starting", async () => {
    const api = show((api) => (api.manager.status = [status("suggestions", 9, true)]));
    api.manager.startDelay = 5_000;
    await screen.findByText(/^Online/);
    await user.click(button("Suggest again"));
    api.manager.online = false;
    await pass(3_500);
    api.manager.online = true;
    await pass(3_500);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/^Looking for new suggestions/)).toBeTruthy();

    api.entries = [makeEntry({ title: "Water plants" })];
    api.manager.status = [status("suggestions", 10, true)];
    await pass(4_000);
    expect(await screen.findByText("Water plants")).toBeTruthy();
  });

  it("gives up after a minute without a run", async () => {
    const api = show();
    api.manager.startDelay = 10 * 60_000;
    await screen.findByText(/^Online/);
    await user.click(button("Suggest again"));
    await pass(62_000);
    expect((await screen.findByRole("alert")).textContent).toBe("The run didn't start. Try again.");
  });

  it("gives up after about a minute too when the Mac hangs", async () => {
    const api = show();
    await screen.findByText(/^Online/);
    await user.click(button("Suggest again"));
    await pass(100);
    api.manager.online = false;
    const real = api.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (input.endsWith("/status")) await new Promise((resolve) => setTimeout(resolve, 20_000));
      return real(input, init);
    });
    await pass(90_000);
    expect((await screen.findByRole("alert")).textContent).toContain("offline");
  });

  it("says that new suggestions failed", async () => {
    const api = show((api) => (api.manager.status = [status("suggestions", 9, true)]));
    await screen.findByText(/^Online/);
    await user.click(button("Suggest again"));
    await pass(4_000);
    api.manager.status = [status("suggestions", 10, false)];
    await pass(4_000);
    const note = await screen.findByText("That didn't work, the lists are still the old ones.");
    expect(note.getAttribute("role")).toBe("status");
    expect(screen.getByText(/Failed: Suggestions, 10:02/)).toBeTruthy();
  });

  it.each(["already running", "about to start"])(
    "follows a run somebody else has started: %s",
    async (when) => {
      const api = show((api) => (api.manager.status = [status("suggestions", 9, true)]));
      await screen.findByText(/^Online/);
      const other = { ...status("suggestions", 10, true), finishedAt: null, ok: null };
      if (when === "already running") api.manager.status = [other];
      else api.failNext("POST", { status: 409, code: "conflict", message: "Still working." });
      await user.click(button("Suggest again"));
      await pass(500);
      api.manager.status = [other];
      await pass(4_000);
      expect(screen.getByText(/^Looking for new suggestions/)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();

      api.entries = [makeEntry({ title: "Water plants" })];
      api.manager.status = [status("suggestions", 10, true)];
      await pass(4_000);
      expect(await screen.findByText("Water plants")).toBeTruthy();
      expect(screen.getByText("The lists are up to date.")).toBeTruthy();
    },
  );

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
