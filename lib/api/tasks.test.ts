import { afterEach, describe, expect, it, vi } from "vitest";
import { createTask, deleteTask, patchTask, reorderTask, restoreTask } from "@/lib/api/tasks";
import {
  createLabel,
  deleteLabel,
  ensureLabels,
  getLabelUsage,
  patchLabel,
} from "@/lib/api/labels";
import { createSeries, deleteSeries, getSeriesOccurrences, patchSeries } from "@/lib/api/series";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import type { Task, TaskSeries } from "@/lib/types";

const task: Task = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Task",
  status: "open",
  priority: "none",
  dueDate: null,
  allDay: false,
  labelIds: [],
  subtasks: [],
  seriesId: null,
  completedAt: null,
  sortOrder: null,
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-01T08:00:00.000Z",
};

function stubFetch(status: number, body?: unknown) {
  const fetchMock = vi.fn(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return () => {
    const [path, init] = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];
    return {
      path,
      method: init.method,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("task writes (#550)", () => {
  it("creates, patches, deletes, restores and reorders on the right paths", async () => {
    let last = stubFetch(201, { data: task });
    await expect(createTask({ title: "Task" })).resolves.toEqual(task);
    expect(last()).toEqual({ path: "/api/v1/tasks", method: "POST", body: { title: "Task" } });

    last = stubFetch(200, { data: { ...task, status: "done" } });
    await patchTask(task.id, { status: "done" });
    expect(last()).toEqual({
      path: `/api/v1/tasks/${task.id}`,
      method: "PATCH",
      body: { status: "done" },
    });

    last = stubFetch(204);
    await expect(deleteTask(task.id)).resolves.toBeUndefined();
    expect(last()).toMatchObject({ path: `/api/v1/tasks/${task.id}`, method: "DELETE" });

    last = stubFetch(200, { data: task });
    await expect(restoreTask(task.id)).resolves.toEqual(task);
    expect(last()).toMatchObject({ path: `/api/v1/tasks/${task.id}/restore`, method: "POST" });

    last = stubFetch(204);
    await reorderTask(task.id, null, "b");
    expect(last()).toEqual({
      path: `/api/v1/tasks/${task.id}/reorder`,
      method: "POST",
      body: { prevId: null, nextId: "b" },
    });
  });

  it("escapes the id in the path", async () => {
    const last = stubFetch(204);
    await deleteTask("a/b");
    expect(last().path).toBe("/api/v1/tasks/a%2Fb");
  });
});

describe("label and series writes (#550)", () => {
  it("ensures labels by name", async () => {
    const label = {
      id: "l1",
      name: "home",
      color: LABEL_COLOR_HEXES[0],
      createdAt: task.createdAt,
    };
    const last = stubFetch(200, { data: { labels: [label], created: [label] } });
    await expect(ensureLabels(["home"])).resolves.toEqual({ labels: [label], created: [label] });
    expect(last()).toEqual({
      path: "/api/v1/labels/ensure",
      method: "POST",
      body: { names: ["home"] },
    });
  });

  it("creates a series", async () => {
    const series: TaskSeries = {
      id: "s1",
      title: "Gym",
      priority: "none",
      labelIds: [],
      subtaskTemplate: [],
      recurrence: { frequency: "weekly", interval: 1, daysOfWeek: [1] },
      startDate: "2026-12-07T07:00:00.000Z",
      allDay: false,
      active: true,
      createdAt: task.createdAt,
      updatedAt: task.createdAt,
    };
    const last = stubFetch(201, { data: series });
    const { recurrence, startDate, title } = series;
    await expect(createSeries({ title, recurrence, startDate })).resolves.toEqual(series);
    expect(last()).toMatchObject({ path: "/api/v1/series", method: "POST" });
  });

  it("deletes a series with the chosen occurrences (#551)", async () => {
    const last = stubFetch(204);
    await expect(deleteSeries("s/1", "all")).resolves.toBeUndefined();
    expect(last()).toMatchObject({
      path: "/api/v1/series/s%2F1?occurrences=all",
      method: "DELETE",
    });
  });
});

describe("series and label edits (#552)", () => {
  const label = { id: "l1", name: "home", color: LABEL_COLOR_HEXES[0], createdAt: task.createdAt };

  it("patches a series and reads its occurrence counts", async () => {
    let last = stubFetch(200, {
      data: {
        id: "s1",
        title: "Gym",
        priority: "none",
        labelIds: [],
        subtaskTemplate: [],
        recurrence: { frequency: "daily", interval: 1 },
        startDate: "2026-12-07T07:00:00.000Z",
        allDay: false,
        active: false,
        createdAt: task.createdAt,
        updatedAt: task.createdAt,
      },
    });
    await expect(patchSeries("s/1", { active: false })).resolves.toMatchObject({ active: false });
    expect(last()).toEqual({
      path: "/api/v1/series/s%2F1",
      method: "PATCH",
      body: { active: false },
    });

    last = stubFetch(200, { data: { upcoming: 3, total: 7 } });
    await expect(getSeriesOccurrences("s1")).resolves.toEqual({ upcoming: 3, total: 7 });
    expect(last()).toMatchObject({ path: "/api/v1/series/s1/occurrences", method: "GET" });
  });

  it("creates, renames, deletes a label and reads its usage", async () => {
    let last = stubFetch(201, { data: label });
    await expect(createLabel({ name: "home", color: label.color })).resolves.toEqual(label);
    expect(last()).toEqual({
      path: "/api/v1/labels",
      method: "POST",
      body: { name: "home", color: label.color },
    });

    last = stubFetch(200, { data: { ...label, name: "Home" } });
    await patchLabel("l1", { name: "Home" });
    expect(last()).toEqual({ path: "/api/v1/labels/l1", method: "PATCH", body: { name: "Home" } });

    last = stubFetch(204);
    await expect(deleteLabel("l/1")).resolves.toBeUndefined();
    expect(last()).toMatchObject({ path: "/api/v1/labels/l%2F1", method: "DELETE" });

    last = stubFetch(200, { data: { taskCount: 4 } });
    await expect(getLabelUsage("l1")).resolves.toBe(4);
    expect(last()).toMatchObject({ path: "/api/v1/labels/l1/usage", method: "GET" });
  });
});
