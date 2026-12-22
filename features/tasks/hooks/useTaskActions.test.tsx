// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { isBacklogTask, sortBacklogTasks } from "@/lib/domain/backlog";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";
import {
  isTempTaskId,
  swapInCreated,
  useCreateTask,
  useDeleteTask,
  usePatchTask,
  useReorderBacklogTask,
} from "@/features/tasks/hooks/useTaskActions";

let api: FakeApi;
let client: QueryClient;
let Wrapper: ReturnType<typeof apiWrapper>["Wrapper"];
const cached = () => client.getQueryData<Task[]>(queryKeys.tasks) ?? [];

function setup(tasks: Task[]) {
  api = createFakeApi({ tasks });
  vi.stubGlobal("fetch", api.fetch);
  ({ client, Wrapper } = apiWrapper(api));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("usePatchTask (#550)", () => {
  beforeEach(() => setup([makeTask({ id: "a", title: "Call mom" })]));

  it("shows the change before the server answers", async () => {
    const gate = api.hold();
    const { result } = renderHook(() => usePatchTask(), { wrapper: Wrapper });
    act(() => result.current.mutate({ id: "a", patch: { status: "done" } }));
    await waitFor(() => expect(cached()[0].status).toBe("done"));
    expect(api.writes()).toEqual(["PATCH /api/v1/tasks/a"]);
    gate.release();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("puts the task back and shows the given toast when the server refuses", async () => {
    api.failNext("PATCH");
    const { result } = renderHook(() => usePatchTask(), { wrapper: Wrapper });
    act(() =>
      result.current.mutate({
        id: "a",
        patch: { status: "done" },
        errorMessage: "Couldn't update “Call mom”.",
      }),
    );
    expect(await screen.findByText("Couldn't update “Call mom”.")).toBeTruthy();
    expect(cached()[0].status).toBe("open");
  });
});

describe("useDeleteTask (#550)", () => {
  beforeEach(() => setup([makeTask({ id: "a", title: "Call mom" }), makeTask({ id: "b" })]));

  it("removes the task at once, then offers Undo, which brings the same task back", async () => {
    const original = cached()[0];
    const { result } = renderHook(() => useDeleteTask(), { wrapper: Wrapper });
    act(() => result.current(original));
    await waitFor(() => expect(cached().map((t) => t.id)).toEqual(["b"]));
    expect(await screen.findByText("Deleted “Call mom”")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.writes()).toContain("POST /api/v1/tasks/a/restore"));
    await waitFor(() => expect(cached().find((t) => t.id === "a")).toEqual(original));
  });

  it("keeps the task and says so when the delete is refused", async () => {
    api.failNext("DELETE");
    const { result } = renderHook(() => useDeleteTask(), { wrapper: Wrapper });
    act(() => result.current(cached()[0]));
    expect(await screen.findByText("Couldn't delete “Call mom”.")).toBeTruthy();
    expect(cached().map((t) => t.id)).toEqual(["a", "b"]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("order and retry (#564)", () => {
  beforeEach(() => setup([makeTask({ id: "a", title: "Call mom" })]));

  it("sends a delete only after the change before it was answered", async () => {
    const gate = api.hold();
    const { result } = renderHook(() => ({ patch: usePatchTask(), remove: useDeleteTask() }), {
      wrapper: Wrapper,
    });
    act(() => result.current.patch.mutate({ id: "a", patch: { status: "done" } }));
    await waitFor(() => expect(api.writes()).toHaveLength(1));
    act(() => result.current.remove(cached()[0]));
    await waitFor(() => expect(cached()).toEqual([]));
    expect(api.writes()).toEqual(["PATCH /api/v1/tasks/a"]);
    gate.release();
    await waitFor(() =>
      expect(api.writes()).toEqual(["PATCH /api/v1/tasks/a", "DELETE /api/v1/tasks/a"]),
    );
    expect(await screen.findByText("Deleted “Call mom”")).toBeTruthy();
  });

  it("brings back only the task when its delete fails, not the list from before", async () => {
    const gate = api.hold();
    api.failNext("DELETE");
    const { result } = renderHook(() => ({ remove: useDeleteTask(), create: useCreateTask() }), {
      wrapper: Wrapper,
    });
    act(() => result.current.remove(cached()[0]));
    await waitFor(() => expect(cached()).toEqual([]));
    act(() => {
      result.current.create({ title: "Buy milk" });
    });
    await waitFor(() => expect(cached()).toHaveLength(1));
    vi.spyOn(client, "invalidateQueries").mockResolvedValue(undefined); // no refetch to hide it
    gate.release();
    await screen.findByText("Couldn't delete “Call mom”.");
    expect(cached().map((t) => t.title)).toEqual(["Call mom", "Buy milk"]);
  });

  it("sends Undo only after the change before it was answered", async () => {
    api.tasks = [...api.tasks, makeTask({ id: "b", title: "Run" })];
    client.setQueryData(queryKeys.tasks, api.tasks);
    const { result } = renderHook(() => ({ patch: usePatchTask(), remove: useDeleteTask() }), {
      wrapper: Wrapper,
    });
    act(() => result.current.remove(cached()[0]));
    const undo = await screen.findByRole("button", { name: "Undo" });
    const gate = api.hold();
    act(() => result.current.patch.mutate({ id: "b", patch: { status: "done" } }));
    await waitFor(() => expect(api.writes()).toContain("PATCH /api/v1/tasks/b"));
    await userEvent.click(undo);
    await waitFor(() => expect(cached()).toHaveLength(2));
    expect(api.writes()).not.toContain("POST /api/v1/tasks/a/restore");
    gate.release();
    await waitFor(() => expect(api.writes()).toContain("POST /api/v1/tasks/a/restore"));
  });

  it("offers Retry for a create the server failed on, which adds the task once", async () => {
    api.failNext("POST");
    const { result } = renderHook(() => useCreateTask(), { wrapper: Wrapper });
    act(() => {
      result.current({ title: "Buy milk" });
    });
    await screen.findByText("Couldn't add “Buy milk”.");
    await waitFor(() => expect(cached()).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(cached().map((t) => t.title)).toEqual(["Call mom", "Buy milk"]));
    await waitFor(() => expect(isTempTaskId(cached()[1].id)).toBe(false));
    expect(api.tasks).toHaveLength(2);
  });

  it("offers no Retry when the server refused the task", async () => {
    api.failNext("POST", { status: 422, code: "validation", message: "Invalid task" });
    const { result } = renderHook(() => useCreateTask(), { wrapper: Wrapper });
    act(() => {
      result.current({ title: "Buy milk" });
    });
    await screen.findByText("Couldn't add “Buy milk”.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("useReorderBacklogTask (#550)", () => {
  beforeEach(() =>
    setup([
      makeTask({ id: "a", dueDate: null, createdAt: "2026-12-01T08:00:00.000Z" }),
      makeTask({ id: "b", dueDate: null, createdAt: "2026-12-02T08:00:00.000Z" }),
      makeTask({ id: "c", dueDate: null, createdAt: "2026-12-03T08:00:00.000Z" }),
    ]),
  );
  const order = () => sortBacklogTasks(cached().filter(isBacklogTask)).map((t) => t.id);

  it("shows the new order at once and sends the neighbours", async () => {
    const gate = api.hold();
    const { result } = renderHook(() => useReorderBacklogTask(), { wrapper: Wrapper });
    let done!: Promise<void>;
    act(() => {
      done = result.current("c", null, "a");
    });
    await waitFor(() => expect(order()).toEqual(["c", "a", "b"]));
    gate.release();
    await act(() => done);
    expect(api.calls.find((c) => c.method === "POST")).toEqual({
      method: "POST",
      path: "/api/v1/tasks/c/reorder",
      body: { prevId: null, nextId: "a" },
    });
  });

  it("rejects, restores the order and says so when the server refuses", async () => {
    api.failNext("POST", { status: 422, code: "validation", message: "Invalid task" });
    const { result } = renderHook(() => useReorderBacklogTask(), { wrapper: Wrapper });
    let outcome!: Promise<void>;
    act(() => {
      outcome = result.current("c", null, "a");
    });
    await expect(outcome).rejects.toBeTruthy();
    expect(await screen.findByText("Couldn't save the new order.")).toBeTruthy();
    expect(order()).toEqual(["a", "b", "c"]);
  });
});

describe("useCreateTask (#551)", () => {
  beforeEach(() => setup([makeTask({ id: "a", title: "Call mom" })]));

  it("shows the task at once under a temporary id, then swaps in the server's task", async () => {
    const gate = api.hold();
    const { result } = renderHook(() => useCreateTask(), { wrapper: Wrapper });
    let shown!: Task;
    act(() => {
      shown = result.current({ title: "Buy milk", priority: "high", dueDate: null });
    });
    expect(isTempTaskId(shown.id)).toBe(true);
    await waitFor(() => expect(cached().map((t) => t.title)).toEqual(["Call mom", "Buy milk"]));
    expect(cached()[1]).toMatchObject({ id: shown.id, priority: "high", status: "open" });
    expect(api.writes()).toEqual(["POST /api/v1/tasks"]);
    gate.release();
    await waitFor(() => expect(isTempTaskId(cached()[1]?.id ?? "temp-")).toBe(false));
    expect(cached()[1].id).toBe(api.tasks[1].id);
  });

  it("removes only the refused task and names it in a toast", async () => {
    api.failNext("POST");
    const gate = api.hold();
    const { result } = renderHook(() => useCreateTask(), { wrapper: Wrapper });
    act(() => {
      result.current({ title: "Refused" });
      result.current({ title: "Kept" });
    });
    await waitFor(() => expect(cached()).toHaveLength(3));
    gate.release();
    expect(await screen.findByText("Couldn't add “Refused”.")).toBeTruthy();
    await waitFor(() => expect(cached().map((t) => t.title)).toEqual(["Call mom", "Kept"]));
  });

  it("adds nothing offline", async () => {
    onlineManager.setOnline(false);
    try {
      const { result } = renderHook(() => useCreateTask(), { wrapper: Wrapper });
      act(() => {
        result.current({ title: "Buy milk" });
      });
      expect(await screen.findByText(/You're offline/)).toBeTruthy();
      expect(cached()).toHaveLength(1);
      expect(api.writes()).toEqual([]);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("refuses changes to a task the server has not answered for yet", async () => {
    const gate = api.hold();
    const { result } = renderHook(() => ({ create: useCreateTask(), patch: usePatchTask() }), {
      wrapper: Wrapper,
    });
    let shown!: Task;
    act(() => {
      shown = result.current.create({ title: "Buy milk" });
    });
    act(() => result.current.patch.mutate({ id: shown.id, patch: { status: "done" } }));
    expect(await screen.findByText("Still saving this task — try again in a moment.")).toBeTruthy();
    expect(api.writes()).toEqual(["POST /api/v1/tasks"]);
    gate.release();
    await waitFor(() => expect(isTempTaskId(cached()[1]?.id ?? "temp-")).toBe(false));
    expect(cached()[1].status).toBe("open");
  });
});

describe("swapInCreated (#551)", () => {
  const real = makeTask({ id: "real", title: "Buy milk" });
  const temp = { ...real, id: "temp-1" };
  const other = makeTask({ id: "b" });

  it("replaces the temporary task in place", () => {
    expect(swapInCreated([temp, other], "temp-1", real)).toEqual([real, other]);
  });

  it("adds the task when a refetch dropped the temporary one", () => {
    expect(swapInCreated([other], "temp-1", real)).toEqual([other, real]);
  });

  it("adds nothing when the refetch already brought the task", () => {
    expect(swapInCreated([real, other], "temp-1", real)).toEqual([real, other]);
  });

  it("leaves a list that is not loaded alone", () => {
    expect(swapInCreated(undefined, "temp-1", real)).toBeUndefined();
  });
});

describe("temporary ids are refused by every instant action (#551)", () => {
  beforeEach(() =>
    setup([
      makeTask({ id: "a", title: "Backlog A", dueDate: null, sortOrder: "a0" }),
      makeTask({ id: "temp-x", title: "Pending", dueDate: null, sortOrder: "a1" }),
    ]),
  );

  it("does not delete a task the server has not answered for yet", async () => {
    const { result } = renderHook(() => useDeleteTask(), { wrapper: Wrapper });
    act(() => result.current(cached()[1]));
    expect(await screen.findByText("Still saving this task — try again in a moment.")).toBeTruthy();
    expect(cached()).toHaveLength(2);
    expect(api.writes()).toEqual([]);
  });

  it("does not reorder next to a task the server has not answered for yet", async () => {
    const { result } = renderHook(() => useReorderBacklogTask(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current("a", "temp-x", null)).rejects.toThrow("Still saving");
    });
    expect(api.writes()).toEqual([]);
  });
});
