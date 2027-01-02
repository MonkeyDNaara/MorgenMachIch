// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";
import SideDrawer, { useDrawerForm } from "@/components/ui/SideDrawer";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import { stubModalDialogs } from "@/lib/test/modalDialogs";
import { parseQuickAdd } from "@/features/quick-add/lib/parseQuickAdd";
import { usePaletteItems } from "@/features/command-palette/hooks/usePaletteItems";

const { push, openTaskDrawer } = vi.hoisted(() => ({ push: vi.fn(), openTaskDrawer: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

function setup(query: string) {
  const api = createFakeApi({ tasks: [makeTask({ id: "a", title: "Call mom" })] });
  vi.stubGlobal("fetch", api.fetch);
  const { client, Wrapper } = apiWrapper(api);
  const quickAdd = parseQuickAdd(query, {
    now: new Date(),
    labels: [],
    recurrence: true,
    newLabels: true,
  });
  const { result } = renderHook(() => usePaletteItems(query, quickAdd, []), { wrapper: Wrapper });
  const cached = () => client.getQueryData<Task[]>(queryKeys.tasks) ?? [];
  const item = (id: string) => result.current.find((i) => i.id === id)!;
  return { api, cached, item };
}

describe("usePaletteItems on the API (#551)", () => {
  it("lists the cached tasks and ticks one off at once", async () => {
    const { api, cached, item } = setup("call");
    act(() => item("task-a").alternate!.run());
    await waitFor(() => expect(cached()[0].status).toBe("done"));
    expect(api.writes()).toEqual(["PATCH /api/v1/tasks/a"]);
  });

  it("adds a task at once with the Add action", async () => {
    const { api, cached, item } = setup("Buy milk");
    await act(async () => item("add-task").run());
    await waitFor(() => expect(cached().map((t) => t.title)).toEqual(["Call mom", "Buy milk"]));
    expect(api.writes()).toEqual(["POST /api/v1/tasks"]);
    expect(await screen.findByText("Added “Buy milk” to the backlog")).toBeTruthy();
  });

  it("says it is offline and adds nothing", async () => {
    const { api, cached, item } = setup("Buy milk");
    onlineManager.setOnline(false);
    await act(async () => item("add-task").run());
    expect(await screen.findByText(/You're offline/)).toBeTruthy();
    expect(cached()).toHaveLength(1);
    expect(api.writes()).toEqual([]);
  });
});

describe("usePaletteItems errors (#564)", () => {
  it("shows the API's own reason when a new #tag is refused", async () => {
    const { api, cached, item } = setup("Buy milk #travel");
    api.failNext(
      "POST",
      { status: 422, code: "validation", message: "You already have 200 labels." },
      "/labels/ensure",
    );
    await act(async () => item("add-task").run());
    expect(await screen.findByText("You already have 200 labels.")).toBeTruthy();
    expect(cached()).toHaveLength(1);
  });
});

describe("usePaletteItems over an open drawer (#626)", () => {
  beforeAll(stubModalDialogs);

  function ChangedForm() {
    useDrawerForm({ dirty: true, busy: false });
    return null;
  }
  function OpenDrawer() {
    const [open, setOpen] = useState(true);
    return (
      <SideDrawer
        open={open}
        onClose={() => setOpen(false)}
        label="Edit task"
        initialFocus="dialog"
      >
        <ChangedForm />
      </SideDrawer>
    );
  }
  const question = () => screen.queryByRole("dialog", { name: "Discard changes?" });

  it.each([
    ["opening a task", "call", "task-a", () => expect(openTaskDrawer).toHaveBeenCalledWith("a")],
    ["a new task", "", "new-task", () => expect(openTaskDrawer).toHaveBeenCalledWith()],
    ["going to a page", "", "go-calendar", () => expect(push).toHaveBeenCalledWith("/calendar")],
  ])("asks before %s", async (_what, query, id, expectDone) => {
    const { item } = setup(query);
    render(<OpenDrawer />);
    act(() => void item(id).run());
    expect(question()).toBeTruthy();
    expect(openTaskDrawer).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expectDone();
  });

  it("adds a task without a question: the drawer stays as it is", async () => {
    const { api, item } = setup("Buy milk");
    render(<OpenDrawer />);
    await act(async () => item("add-task").run());
    expect(question()).toBeNull();
    expect(api.writes()).toEqual(["POST /api/v1/tasks"]);
  });
});

describe("usePaletteItems length limit (#656)", () => {
  it.each([
    ["title", 500, (n: number) => "x".repeat(n)],
    ["series title", 500, (n: number) => `${"x".repeat(n)} every mon`],
    ["new label", 100, (n: number) => `Trip #${"x".repeat(n)}`],
  ])("offers the Add action up to the limit of a %s only", (_name, max, text) => {
    expect(setup(text(max)).item("add-task")).toBeTruthy();
    expect(setup(text(max + 1)).item("add-task")).toBeUndefined();
  });
});
