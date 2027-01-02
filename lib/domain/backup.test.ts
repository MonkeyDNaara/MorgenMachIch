import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BACKUP_VERSION,
  backupFileName,
  buildBackup,
  parseBackup,
  validateRows,
  serializeBackup,
} from "@/lib/domain/backup";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import { localDate } from "@/lib/test/factories";
import type { Task } from "@/lib/types";

const NOW = "2026-09-30T10:00:00.000Z";
const label = { id: "l1", name: "Work", color: LABEL_COLOR_HEXES[0], createdAt: NOW };
const series = {
  id: "s1",
  title: "Water plants",
  priority: "low" as const,
  labelIds: ["l1"],
  subtaskTemplate: [],
  recurrence: { frequency: "daily" as const, interval: 1 },
  startDate: NOW,
  allDay: true,
  active: true,
  createdAt: NOW,
  updatedAt: NOW,
};
const task = (overrides: Partial<Task> = {}): Task => ({
  id: "t1",
  title: "Do it",
  status: "open",
  priority: "none",
  dueDate: NOW,
  allDay: false,
  labelIds: ["l1"],
  subtasks: [],
  seriesId: null,
  createdAt: NOW,
  updatedAt: NOW,
  completedAt: null,
  sortOrder: null,
  ...overrides,
});
const settings = { id: "app" as const, statsSince: null };
const good = {
  tasks: [task(), task({ id: "t2", seriesId: "s1" })],
  taskSeries: [series],
  labels: [label],
};

/** A backup file as text. `data` and the envelope fields can be anything — that's the point. */
const file = (data: unknown, envelope: Record<string, unknown> = {}) =>
  JSON.stringify({ app: "morgenmachich", version: 3, exportedAt: NOW, data, ...envelope });
const errorsOf = (text: string) => {
  const result = parseBackup(text);
  if (result.ok) throw new Error("expected the backup to be rejected");
  return result.errors;
};

describe("buildBackup / serializeBackup / parseBackup", () => {
  it("round-trips a full backup, settings included", () => {
    const withSettings = {
      ...good,
      settings: { id: "app" as const, statsSince: "2026-10-08T22:00:00.000Z" },
    };
    const result = parseBackup(serializeBackup(buildBackup(withSettings, new Date(NOW))));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.backup.version).toBe(BACKUP_VERSION);
    expect(result.backup.data.tasks).toHaveLength(2);
    expect(result.backup.data.labels).toHaveLength(1);
    expect(result.backup.data.settings).toEqual(withSettings.settings);
  });

  it("writes the file without indentation, format and version unchanged (#662)", () => {
    const text = serializeBackup(buildBackup({ ...good, settings }, new Date(NOW)));
    expect(text).not.toContain("\n");
    expect(JSON.parse(text)).toEqual({
      app: "morgenmachich",
      version: BACKUP_VERSION,
      exportedAt: NOW,
      data: { ...good, settings },
    });
  });

  it("accepts a valid file and empty collections", () => {
    expect(parseBackup(file({ ...good, settings })).ok).toBe(true);
    expect(parseBackup(file({ tasks: [], taskSeries: [], labels: [], settings })).ok).toBe(true);
  });
});

describe("parseBackup — versions (#226)", () => {
  it("fills default settings for a v1 file and ignores stray settings there", () => {
    const v1 = parseBackup(file(good, { version: 1 }));
    expect(v1.ok && v1.backup.data.settings).toEqual({ id: "app", statsSince: null });
    expect(parseBackup(file({ ...good, settings: { id: "nope" } }, { version: 1 })).ok).toBe(true);
  });

  it("requires valid settings in a v2 and v3 file", () => {
    expect(errorsOf(file(good, { version: 2 }))[0]).toContain("settings");
    expect(errorsOf(file(good))[0]).toContain("settings");
    expect(parseBackup(file({ ...good, settings: { id: "app", statsSince: 5 } })).ok).toBe(false);
  });

  it("imports v1 and v2 tasks without sortOrder as null (#75)", () => {
    const withoutOrder: Record<string, unknown> = task({ dueDate: null });
    delete withoutOrder.sortOrder;
    for (const [version, extra] of [
      [1, {}],
      [2, { settings }],
    ] as const) {
      const result = parseBackup(file({ ...good, ...extra, tasks: [withoutOrder] }, { version }));
      expect(result.ok && result.backup.data.tasks[0].sortOrder).toBeNull();
    }
  });

  it("keeps sortOrder from a v3 file and rejects a broken key", () => {
    const keyed = file({ ...good, settings, tasks: [task({ sortOrder: "V" })] });
    const result = parseBackup(keyed);
    expect(result.ok && result.backup.data.tasks[0].sortOrder).toBe("V");
    const broken = file({ ...good, settings, tasks: [task({ sortOrder: "V0" })] });
    expect(errorsOf(broken)[0]).toContain("sortOrder");
  });

  it("rejects newer and invalid versions", () => {
    expect(errorsOf(file({ ...good, settings }, { version: 5 }))[0]).toContain("newer version");
    expect(errorsOf(file(good, { version: 0 })).join()).toContain("format version");
    expect(errorsOf(file(good, { version: "1" })).join()).toContain("format version");
  });
});

describe("parseBackup — envelope", () => {
  it.each([
    ["invalid JSON", "{nope", "isn't valid JSON"],
    ["an array root", "[]", "doesn't look like"],
    ["another app", file(good, { app: "other" }), "doesn't look like"],
    ["a missing export date", file(good, { exportedAt: undefined }), "export date"],
    ["missing lists", file({ tasks: [] }), "missing its tasks"],
  ])("rejects %s", (_name, text, message) => {
    expect(errorsOf(text).join("\n")).toContain(message);
  });
});

describe("parseBackup — rows and references", () => {
  const data = (overrides: Record<string, unknown>) => file({ ...good, settings, ...overrides });

  it.each([
    [
      "an invalid row (named by position)",
      { tasks: [task({ status: "weird" as Task["status"] })] },
      "Task #1",
    ],
    ["the failing field", { tasks: [task({ priority: "x" as Task["priority"] })] }, "priority"],
    ["duplicate ids", { tasks: [task(), task()] }, "duplicate id"],
    [
      "a missing label",
      { tasks: [task({ labelIds: ["nope"] })] },
      "label(s) that aren't in the file",
    ],
    ["a missing series", { tasks: [task({ seriesId: "nope" })] }, "series that isn't in the file"],
    [
      "a series with a missing label",
      { taskSeries: [{ ...series, labelIds: ["nope"] }] },
      'Series "Water plants"',
    ],
    ["an unknown label color", { labels: [{ ...label, color: "#123456" }] }, "Label #1"],
  ])("reports %s", (_name, overrides, message) => {
    expect(errorsOf(data(overrides)).join("\n")).toContain(message);
  });

  it("caps the list at 20 errors plus a summary", () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      task({ id: `x${i}`, status: "weird" as Task["status"] }),
    );
    const errors = errorsOf(data({ tasks: many }));
    expect(errors).toHaveLength(21);
    expect(errors[20]).toBe("…and more problems.");
  });

  it("stops checking once there are more problems than it lists (#651)", () => {
    let read = 0;
    const row = {
      get id() {
        read++;
        return 1;
      },
    };
    const errors: string[] = [];
    validateRows("Task", Array(1000).fill(row), z.object({ id: z.string() }), errors);
    expect(errors).toHaveLength(21);
    expect(read).toBe(21);
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `S${i}` }));
  const subtasks = (n: number) => many(n).map((s, i) => ({ ...s, id: `${i}`, done: false }));
  const ids = (n: number) => Array<string>(n).fill("l1");
  it.each([
    [
      "subtasks",
      { tasks: [task({ subtasks: subtasks(500) })] },
      { tasks: [task({ subtasks: subtasks(501) })] },
    ],
    [
      "labels",
      { tasks: [task({ labelIds: ids(200) })] },
      { tasks: [task({ labelIds: ids(201) })] },
    ],
    [
      "series subtasks",
      { taskSeries: [{ ...series, subtaskTemplate: many(500) }] },
      { taskSeries: [{ ...series, subtaskTemplate: many(501) }] },
    ],
    [
      "series labels",
      { taskSeries: [{ ...series, labelIds: ids(200) }] },
      { taskSeries: [{ ...series, labelIds: ids(201) }] },
    ],
  ])("accepts %s at the limit and refuses more (#651)", (_name, atLimit, above) => {
    expect(parseBackup(data(atLimit)).ok).toBe(true);
    expect(errorsOf(data(above))[0]).toMatch(/^(Task|Series) #1 .*Too big/);
  });
});

describe("parseBackup — legacy dates (#548)", () => {
  it("normalises datetimes that are valid dates but not strict ISO", () => {
    const old = {
      tasks: [
        task({ dueDate: "2026-09-30T12:00:00+0200" as string, completedAt: "Wed Sep 30 2026" }),
      ],
      taskSeries: [{ ...series, startDate: "2026-09-30" }],
      labels: [{ ...label, createdAt: "2026-09-30T10:00:00.000+0000" }],
      settings: { id: "app", statsSince: "2026-09-01T00:00:00.000+0200" },
    };
    const result = parseBackup(file(old, { version: 2 }));
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const [t] = result.backup.data.tasks;
    expect(t.dueDate).toBe("2026-09-30T10:00:00.000Z");
    expect(t.completedAt).toBe(new Date("Wed Sep 30 2026").toISOString());
    expect(result.backup.data.taskSeries[0].startDate).toBe(new Date("2026-09-30").toISOString());
    expect(result.backup.data.labels[0].createdAt).toBe(NOW);
    expect(result.backup.data.settings.statsSince).toBe("2026-08-31T22:00:00.000Z");
  });

  it("normalises a timestamp without seconds", () => {
    const old = { ...good, tasks: [task({ dueDate: "2026-09-30T10:00Z" })] };
    const result = parseBackup(file({ ...old, settings }));
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.backup.data.tasks[0].dueDate).toBe(NOW);
  });

  it("turns a full ISO series end date into its day", () => {
    const old = {
      ...good,
      taskSeries: [
        { ...series, recurrence: { ...series.recurrence, endDate: "2026-12-31T00:00:00.000Z" } },
      ],
    };
    const result = parseBackup(file(old, { version: 1 }));
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.backup.data.taskSeries[0].recurrence.endDate).toBe("2026-12-31");
  });

  it("still rejects dates that are no date at all, naming the field", () => {
    const broken = {
      ...good,
      tasks: [task({ dueDate: "morgen" })],
      taskSeries: [{ ...series, startDate: "soon" }],
      labels: [label],
    };
    const errors = errorsOf(file({ ...broken, settings }));
    expect(errors).toContain('Task #1 ("Do it") is invalid — dueDate: Invalid ISO datetime');
    expect(errors).toContain(
      'Series #1 ("Water plants") is invalid — startDate: Invalid ISO datetime',
    );
  });

  it("does not change a strict file", () => {
    const result = parseBackup(file({ ...good, settings }));
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.backup.data.tasks[0].dueDate).toBe(NOW);
  });
});

describe("backupFileName", () => {
  it("uses the local date and an optional label", () => {
    expect(backupFileName(localDate(2026, 9, 5))).toBe("morgenmachich-backup-2026-09-05.json");
    expect(backupFileName(localDate(2026, 9, 5), "before-import")).toBe(
      "morgenmachich-backup-before-import-2026-09-05.json",
    );
  });
});

describe("parseBackup — dashboard entries (#426)", () => {
  const entry = {
    id: "e1",
    date: "2026-12-30",
    kind: "review",
    source: "improvement",
    title: null,
    body: "Good day",
    createdAt: NOW,
    updatedAt: NOW,
  };
  const withEntries = (dashboardEntries: unknown) =>
    file({ ...good, settings, dashboardEntries }, { version: 4 });

  it("reads them, and leaves them out when the file has none", () => {
    const result = parseBackup(withEntries([entry]));
    expect(result.ok && result.backup.data.dashboardEntries).toEqual([entry]);
    const older = parseBackup(file({ ...good, settings }));
    expect(older.ok && "dashboardEntries" in older.backup.data).toBe(false);
  });

  it("refuses two reviews of a day, other kinds and a broken list", () => {
    expect(errorsOf(withEntries([entry, { ...entry, id: "e2" }]))).toEqual([
      "There is more than one review entry for 2026-12-30.",
    ]);
    expect(errorsOf(withEntries([{ ...entry, kind: "suggestion" }]))[0]).toContain("kind");
    expect(errorsOf(withEntries([{ ...entry, date: "0000-01-01" }]))[0]).toContain("date");
    expect(errorsOf(withEntries("none"))).toEqual(["The backup's dashboard entries are invalid."]);
  });

  it("removes control characters, and names a text that would be left blank", () => {
    const parsed = (changes: object) => {
      const result = parseBackup(withEntries([{ ...entry, ...changes }]));
      return result.ok ? result.backup.data.dashboardEntries?.[0] : result.errors[0];
    };
    expect(parsed({ title: "a\u0001b", body: "c\u0002\n\td" })).toMatchObject({
      title: "ab",
      body: "c\n\td",
    });
    expect(parsed({ title: "\u0001 ", body: "\u0002\n" })).toMatchObject({
      title: "Untitled",
      body: "Untitled",
    });
    expect(parsed({ title: null })).toMatchObject({ title: null });
    expect(parsed({ body: "" })).toContain("body");
    expect(parsed({ body: " \n" })).toContain("body");
    expect(parsed({ title: " " })).toContain("title");
  });
});

describe("parseBackup — text length (#656)", () => {
  const text = (length: number) => "x".repeat(length);
  const subtask = (length: number) => ({ id: "a", title: text(length), done: false });
  const withData = (data: object) => file({ ...good, settings, ...data });

  it.each([
    ["Task", "title", 500, (n: number) => ({ tasks: [task({ title: text(n) })] })],
    [
      "Task",
      "subtasks.0.title",
      500,
      (n: number) => ({ tasks: [task({ subtasks: [subtask(n)] })] }),
    ],
    ["Series", "title", 500, (n: number) => ({ taskSeries: [{ ...series, title: text(n) }] })],
    [
      "Series",
      "subtaskTemplate.0.title",
      500,
      (n: number) => ({ taskSeries: [{ ...series, subtaskTemplate: [{ title: text(n) }] }] }),
    ],
    ["Label", "name", 100, (n: number) => ({ labels: [{ ...label, name: text(n) }] })],
  ])("%s %s: accepts the limit and names the row above it", (kind, field, max, rows) => {
    expect(parseBackup(withData({ tasks: [], ...rows(max) })).ok).toBe(true);
    const [error] = errorsOf(withData({ tasks: [], ...rows(max + 1) }));
    expect(error).toMatch(new RegExp(`^${kind} #1 `));
    expect(error).toContain(`${field}: At most ${max} characters`);
  });

  it("shortens a long title in the message", () => {
    const [error] = errorsOf(withData({ tasks: [task({ title: text(100_000) })] }));
    expect(error).toBe(`Task #1 ("${text(80)}…") is invalid — title: At most 500 characters`);
  });
});

describe("parseBackup — control characters (#665)", () => {
  const importOf = (data: object) => {
    const result = parseBackup(file({ ...good, settings, ...data }));
    if (!result.ok) throw new Error(result.errors.join());
    return result.backup.data;
  };

  it("removes them in titles, subtasks, templates, notes and label names", () => {
    const subtasks = [{ id: "a", title: "S\u0001ub", done: true }];
    const data = importOf({
      tasks: [task({ title: "\u0001Do it\u001f", notes: "a\u0002\tb\r\nc", subtasks })],
      taskSeries: [
        {
          ...series,
          title: "Wa\u0003ter",
          notes: "\u0004",
          subtaskTemplate: [{ title: "x\u0005" }],
        },
      ],
      labels: [{ ...label, name: "Wo\u0006rk" }],
    });
    expect(data.tasks[0]).toEqual(
      task({
        title: "Do it",
        notes: "a\tb\r\nc",
        subtasks: [{ id: "a", title: "Sub", done: true }],
      }),
    );
    expect(data.taskSeries[0]).toEqual({
      ...series,
      title: "Water",
      notes: "",
      subtaskTemplate: [{ title: "x" }],
    });
    expect(data.labels[0].name).toBe("Work");
  });

  it("counts the limits without them", () => {
    const title = `${"x".repeat(500)}\u0001`;
    expect(importOf({ tasks: [task({ title })] }).tasks[0].title).toHaveLength(500);
  });

  const subtask = (id: string, title: string) => ({ id, title, done: false });

  it("names a task, series or label that would be left without a name", () => {
    const data = importOf({
      tasks: [task({ title: "\u0001\u0002" })],
      taskSeries: [{ ...series, title: "\u0003" }],
      labels: [{ ...label, name: "\u0004" }],
    });
    expect(data.tasks[0].title).toBe("Untitled");
    expect(data.tasks[0].labelIds).toEqual(["l1"]);
    expect(data.taskSeries[0].title).toBe("Untitled");
    expect(data.labels[0]).toEqual({ ...label, name: "Untitled" });
  });

  it("leaves out a subtask or template item that would be left without a title", () => {
    const data = importOf({
      tasks: [
        task({ subtasks: [subtask("a", "One"), subtask("b", "\u0001"), subtask("c", "Two")] }),
      ],
      taskSeries: [{ ...series, subtaskTemplate: [{ title: "\u0002" }, { title: "Keep" }] }],
    });
    expect(data.tasks[0].subtasks).toEqual([subtask("a", "One"), subtask("c", "Two")]);
    expect(data.taskSeries[0].subtaskTemplate).toEqual([{ title: "Keep" }]);
  });

  it("keeps the spaces of a text that also holds control characters", () => {
    const data = importOf({
      tasks: [task({ title: "\u0001 ", subtasks: [subtask("a", " \u0002")] })],
    });
    expect(data.tasks[0].title).toBe(" ");
    expect(data.tasks[0].subtasks[0].title).toBe(" ");
  });

  it("still refuses a text that was empty in the file", () => {
    const refused = (data: object) => errorsOf(file({ ...good, settings, ...data }))[0];
    expect(refused({ tasks: [task({ title: "" })] })).toContain("title");
    expect(refused({ tasks: [task({ subtasks: [subtask("a", "")] })] })).toContain("subtasks");
    expect(refused({ taskSeries: [{ ...series, title: "" }] })).toContain("title");
    expect(refused({ taskSeries: [{ ...series, subtaskTemplate: [{ title: "" }] }] })).toContain(
      "subtaskTemplate",
    );
    expect(refused({ labels: [{ ...label, name: "" }] })).toContain("name");
  });

  it("takes names that become equal like names that are equal", () => {
    const labels = [label, { ...label, id: "l2", name: "Work\u0001" }];
    expect(importOf({ labels }).labels.map(({ name }) => name)).toEqual(["Work", "Work"]);
  });
});
