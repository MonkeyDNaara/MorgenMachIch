import { describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import {
  LabelCreateBodySchema,
  LabelEnsureBodySchema,
  LabelPatchBodySchema,
  MAX_ENSURE_NAMES,
  newTaskFromBody,
  SettingsPatchBodySchema,
  TaskCreateBodySchema,
  TaskPatchBodySchema,
  taskPatchFromBody,
  TaskReorderBodySchema,
} from "@/lib/types/api";

describe("SettingsPatchBodySchema (#455)", () => {
  it("accepts any subset of the settings", () => {
    expect(SettingsPatchBodySchema.parse({})).toEqual({});
    expect(SettingsPatchBodySchema.parse({ timeZone: "Europe/Berlin" })).toEqual({
      timeZone: "Europe/Berlin",
    });
    expect(SettingsPatchBodySchema.parse({ statsSince: null })).toEqual({ statsSince: null });
  });

  it("refuses fields the server owns and unknown time zones", () => {
    for (const body of [{ source: "claude" }, { id: "app" }, { userId: "x" }]) {
      expect(SettingsPatchBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(SettingsPatchBodySchema.safeParse({ timeZone: "Mars/Base" }).success).toBe(false);
  });
});

describe("label body schemas (#457)", () => {
  const color = LABEL_COLOR_HEXES[0];

  it("create needs a name and a palette color, nothing the server owns", () => {
    expect(LabelCreateBodySchema.parse({ name: "work", color })).toEqual({ name: "work", color });
    for (const body of [
      { name: "work" },
      { name: "", color },
      { name: "work", color: "#123456" },
    ]) {
      expect(LabelCreateBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(LabelCreateBodySchema.safeParse({ name: "work", color, id: "x" }).success).toBe(false);
  });

  it("patch takes any subset of name and color", () => {
    expect(LabelPatchBodySchema.parse({})).toEqual({});
    expect(LabelPatchBodySchema.parse({ color })).toEqual({ color });
    expect(LabelPatchBodySchema.safeParse({ createdAt: "2026-01-01" }).success).toBe(false);
  });

  it("ensure takes 1 to MAX_ENSURE_NAMES non-empty names", () => {
    expect(LabelEnsureBodySchema.parse({ names: ["post"] })).toEqual({ names: ["post"] });
    expect(LabelEnsureBodySchema.safeParse({ names: [] }).success).toBe(false);
    expect(LabelEnsureBodySchema.safeParse({ names: [""] }).success).toBe(false);
    const tooMany = Array.from({ length: MAX_ENSURE_NAMES + 1 }, (_, i) => `l${i}`);
    expect(LabelEnsureBodySchema.safeParse({ names: tooMany }).success).toBe(false);
  });
});

describe("task body schemas (#458)", () => {
  it("create fills the defaults and the builder adds subtask ids and seriesId null", () => {
    const body = TaskCreateBodySchema.parse({ title: "Call mom", subtasks: [{ title: "dial" }] });
    expect(body).toEqual({
      title: "Call mom",
      priority: "none",
      dueDate: null,
      allDay: false,
      labelIds: [],
      subtasks: [{ title: "dial", done: false }],
    });
    const input = newTaskFromBody(body);
    expect(input.seriesId).toBeNull();
    expect(input.subtasks).toEqual([{ id: expect.any(String), title: "dial", done: false }]);
  });

  it("create refuses server-owned fields, a subtask id and a due date without a zone", () => {
    for (const extra of [
      { status: "open" },
      { seriesId: null },
      { completedAt: null },
      { sortOrder: null },
      { subtasks: [{ id: "x", title: "a" }] },
      { dueDate: "2026-12-02T09:00:00" },
      { dueDate: "tomorrow" },
    ]) {
      const result = TaskCreateBodySchema.safeParse({ title: "x", ...extra });
      expect(result.success, JSON.stringify(extra)).toBe(false);
    }
    expect(
      TaskCreateBodySchema.safeParse({ title: "x", dueDate: "2026-12-02T08:00:00Z" }).success,
    ).toBe(true);
  });

  it("patch takes any subset, keeps sent subtask ids and never completedAt", () => {
    expect(taskPatchFromBody(TaskPatchBodySchema.parse({}))).toEqual({});
    const patch = taskPatchFromBody(
      TaskPatchBodySchema.parse({
        status: "done",
        subtasks: [{ id: "s1", title: "a" }, { title: "b" }],
      }),
    );
    expect(patch.status).toBe("done");
    expect(patch.subtasks).toEqual([
      { id: "s1", title: "a", done: false },
      { id: expect.any(String), title: "b", done: false },
    ]);
    expect(TaskPatchBodySchema.safeParse({ completedAt: null }).success).toBe(false);
    expect(TaskPatchBodySchema.safeParse({ seriesId: null }).success).toBe(false);
  });

  it("reorder needs both neighbours, null for the start or end", () => {
    expect(TaskReorderBodySchema.parse({ prevId: null, nextId: "b" })).toEqual({
      prevId: null,
      nextId: "b",
    });
    expect(TaskReorderBodySchema.safeParse({ prevId: null }).success).toBe(false);
  });
});
