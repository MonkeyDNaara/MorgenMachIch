// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import type { QueryClient } from "@tanstack/react-query";
import TaskCard from "@/features/tasks/components/card/TaskCard";
import { useTasks } from "@/hooks/useServerData";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeLabel, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

let api: FakeApi;
let client: QueryClient;
let Wrapper: ReturnType<typeof apiWrapper>["Wrapper"];

function useFakeApi(tasks: Task[] = []) {
  api = createFakeApi({ tasks });
  vi.stubGlobal("fetch", api.fetch);
  ({ client, Wrapper } = apiWrapper(api));
}
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: Wrapper });

beforeEach(() => useFakeApi());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LONG_TITLE = "Neue Bewerbungsfotos machen lassen beim Fotografen in Neustrelitz";
const labels = [
  makeLabel({ id: "l1", name: "Private" }),
  makeLabel({ id: "l2", name: "Health" }),
  makeLabel({ id: "l3", name: "Work" }),
];

describe("TaskCard readable titles (#537)", () => {
  it("clamps the title to two lines and shows the full title on hover", () => {
    render(<TaskCard task={makeTask({ title: LONG_TITLE })} labels={[]} />);
    const title = screen.getByText(LONG_TITLE);
    expect(title.getAttribute("title")).toBe(LONG_TITLE);
    expect(title.className).toContain("line-clamp-2");
    expect(title.className).not.toContain("truncate");
  });

  it("is a container-query card", () => {
    const { container } = render(<TaskCard task={makeTask()} labels={[]} />);
    expect((container.firstElementChild as HTMLElement).className).toContain("@container");
  });

  it("still renders label chips, the overflow count and the skip action", () => {
    const task = makeTask({ labelIds: ["l1", "l2", "l3"], seriesId: "series-1" });
    render(<TaskCard task={task} labels={labels} />);
    expect(screen.getByText("Private")).toBeTruthy();
    expect(screen.getByText("Health")).toBeTruthy();
    expect(screen.getByText("+1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip this occurrence" })).toBeTruthy();
  });

  it("still renders Plan on backlog cards and Snooze on cards due today", () => {
    render(
      <>
        <TaskCard task={makeTask({ dueDate: null })} labels={[]} showAge showPlan />
        <TaskCard task={makeTask({ dueDate: new Date().toISOString() })} labels={[]} />
      </>,
    );
    expect(screen.getByRole("button", { name: "Plan for…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move to tomorrow" })).toBeTruthy();
  });

  it("always shows the snooze button on narrow cards (#539)", () => {
    const today = new Date();
    const dueToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).toISOString();
    render(<TaskCard task={makeTask({ dueDate: dueToday, allDay: true })} labels={[]} />);
    const snooze = screen.getByRole("button", { name: "Move to tomorrow" });
    expect(snooze.className).toContain("opacity-0");
    expect(snooze.className).toContain("@max-sm:opacity-100");
  });

  it("renders no second row without labels and actions", () => {
    const task = makeTask({ title: "Plain", status: "done" });
    render(<TaskCard task={task} labels={[]} />);
    const titleButton = screen.getByRole("button", { name: /Plain/ });
    expect(titleButton.parentElement?.children).toHaveLength(1);
  });

  it("keeps the focus order: status circle, title, labels and actions", () => {
    const task = makeTask({ title: "Order", labelIds: ["l1"], seriesId: "series-1" });
    render(<TaskCard task={task} labels={labels} />);
    const names = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names[0]).toBe("Mark as complete");
    expect(names[1]).toContain("Order");
    expect(names.at(-1)).toBe("Skip this occurrence");
  });
});

/** The card as the lists show it: always the cached version of the task. */
function CachedCard() {
  const task = useTasks().data?.[0];
  return task ? <TaskCard task={task} labels={[]} /> : null;
}
const cachedTask = () => client.getQueryData<Task[]>(queryKeys.tasks)?.[0];

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

describe("TaskCard instant actions (#550)", () => {
  it("ticks off at once and puts the task back with a toast when the server refuses", async () => {
    useFakeApi([makeTask({ id: "a", title: "Call mom" })]);
    const gate = api.hold();
    api.failNext("PATCH");
    render(<CachedCard />);
    await userEvent.click(screen.getByRole("button", { name: "Mark as complete" }));
    expect(screen.getByRole("button", { name: "Mark as incomplete" })).toBeTruthy();
    gate.release();
    expect(await screen.findByText("Couldn't update “Call mom”.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark as complete" })).toBeTruthy();
  });

  it("ends in the state of the last of two quick clicks, and the server agrees", async () => {
    useFakeApi([makeTask({ id: "a" })]);
    render(<CachedCard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Mark as complete" }));
    await user.click(screen.getByRole("button", { name: "Mark as incomplete" }));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(api.calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([
      { status: "done" },
      { status: "open" },
    ]);
    expect(api.tasks[0].status).toBe("open");
    expect(cachedTask()?.status).toBe("open");
  });

  it("snooze that fails: the task returns to its old day and a toast explains it", async () => {
    const dueToday = startOfToday().toISOString();
    useFakeApi([makeTask({ id: "a", title: "Call mom", dueDate: dueToday, allDay: true })]);
    const gate = api.hold();
    api.failNext("PATCH");
    render(<CachedCard />);
    await userEvent.click(screen.getByRole("button", { name: "Move to tomorrow" }));
    await waitFor(() => expect(cachedTask()?.dueDate).not.toBe(dueToday));
    gate.release();
    expect(await screen.findByText("Couldn't move “Call mom”.")).toBeTruthy();
    expect(cachedTask()?.dueDate).toBe(dueToday);
  });

  it("snooze offers Undo, which moves the task back to today", async () => {
    const dueToday = startOfToday().toISOString();
    useFakeApi([makeTask({ id: "a", title: "Call mom", dueDate: dueToday, allDay: true })]);
    render(<CachedCard />);
    await userEvent.click(screen.getByRole("button", { name: "Move to tomorrow" }));
    expect(await screen.findByText("Moved “Call mom” to tomorrow")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.tasks[0].dueDate).toBe(dueToday));
    await waitFor(() => expect(cachedTask()?.dueDate).toBe(dueToday));
  });
});
