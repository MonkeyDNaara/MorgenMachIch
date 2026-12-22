import { describe, expect, it } from "vitest";
import type { Task } from "@/lib/types";
import { applyTaskPatch, revertTaskPatch } from "@/lib/domain/applyTaskPatch";

const base: Task = {
  id: "t1",
  title: "Task",
  status: "open",
  priority: "none",
  dueDate: "2026-12-18T09:00:00.000Z",
  allDay: false,
  labelIds: [],
  subtasks: [{ id: "s1", title: "step", done: false }],
  seriesId: null,
  completedAt: null,
  sortOrder: null,
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-01T08:00:00.000Z",
};
const now = new Date("2026-12-19T10:00:00.000Z");

describe("applyTaskPatch (#550)", () => {
  it("sets completedAt when a task becomes done, clears it when it opens again", () => {
    const done = applyTaskPatch(base, { status: "done" }, now);
    expect(done).toMatchObject({ status: "done", completedAt: now.toISOString() });
    expect(applyTaskPatch(done, { status: "open" }, now).completedAt).toBeNull();
  });

  it("keeps completedAt while the task stays done, and clears it for skipped", () => {
    const done = { ...base, status: "done" as const, completedAt: "2026-12-18T10:00:00.000Z" };
    expect(applyTaskPatch(done, { title: "New" }, now).completedAt).toBe(done.completedAt);
    expect(applyTaskPatch(base, { status: "skipped" }, now).completedAt).toBeNull();
  });

  it("changes the patched fields only and leaves subtasks to the server", () => {
    const next = applyTaskPatch(
      base,
      { dueDate: null, allDay: true, subtasks: [{ title: "x", done: true }] },
      now,
    );
    expect(next).toEqual({ ...base, dueDate: null, allDay: true });
  });
});

describe("revertTaskPatch (#554)", () => {
  it("puts back only the fields of the refused patch and keeps a later change", () => {
    const before: Task = { ...base, title: "Old", priority: "low" };
    // The refused patch changed the title; a later, still pending patch changed the priority.
    const current = { ...before, title: "Refused", priority: "high" as const };
    const reverted = revertTaskPatch(current, before, { title: "Refused" });
    expect(reverted.title).toBe("Old");
    expect(reverted.priority).toBe("high");
  });

  it("puts completedAt back with the status", () => {
    const before = base;
    const current = applyTaskPatch(before, { status: "done" }, now);
    const reverted = revertTaskPatch(current, before, { status: "done" });
    expect(reverted.status).toBe("open");
    expect(reverted.completedAt).toBeNull();
  });
});
