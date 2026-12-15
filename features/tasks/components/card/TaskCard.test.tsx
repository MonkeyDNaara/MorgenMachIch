// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import TaskCard from "@/features/tasks/components/card/TaskCard";
import { makeLabel, makeTask } from "@/lib/test/factories";

vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));
vi.mock("@/lib/db/tasks", () => ({ updateTask: vi.fn() }));
vi.mock("@/components/ui/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));

afterEach(cleanup);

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
