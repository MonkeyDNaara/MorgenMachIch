// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, screen, waitFor } from "@testing-library/react";
import { onlineManager } from "@tanstack/react-query";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import { parseQuickAdd } from "@/features/quick-add/lib/parseQuickAdd";
import { usePaletteItems } from "@/features/command-palette/hooks/usePaletteItems";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

afterEach(() => {
  cleanup();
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
