// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/ToastProvider";
import {
  TaskDrawerProvider,
  useTaskDrawer,
} from "@/features/tasks/components/drawer/TaskDrawerProvider";

const wrapper = ({ children }: { children: ReactNode }) => (
  <ToastProvider>
    <TaskDrawerProvider>{children}</TaskDrawerProvider>
  </ToastProvider>
);

afterEach(cleanup);

describe("TaskDrawerProvider (#564)", () => {
  it("doesn't open a task that is still being created, and says why", () => {
    const { result } = renderHook(() => useTaskDrawer(), { wrapper });
    act(() => result.current.openTaskDrawer("temp-1"));
    expect(result.current.state).toEqual({ open: false });
    expect(screen.getByText("Still saving this task — try again in a moment.")).toBeTruthy();
  });

  it("opens a saved task and the empty form", () => {
    const { result } = renderHook(() => useTaskDrawer(), { wrapper });
    act(() => result.current.openTaskDrawer("a"));
    expect(result.current.state).toEqual({ open: true, taskId: "a" });
    act(() => result.current.openTaskDrawer());
    expect(result.current.state).toEqual({ open: true, taskId: null });
  });
});
