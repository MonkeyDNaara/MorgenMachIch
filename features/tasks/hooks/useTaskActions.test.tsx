// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { isBacklogTask, sortBacklogTasks } from "@/lib/domain/backlog";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";
import {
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
