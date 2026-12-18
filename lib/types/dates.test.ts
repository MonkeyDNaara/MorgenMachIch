import { describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import {
  AppSettingsSchema,
  LabelSchema,
  RecurrenceRuleSchema,
  TaskSchema,
  TaskSeriesSchema,
} from "@/lib/types";

/** #548: the domain schemas say what a date is (strict for every new write). */
const NOW = "2026-12-18T10:00:00.000Z";
const task = {
  id: "t1",
  title: "Pay rent",
  status: "open",
  priority: "none",
  dueDate: NOW,
  allDay: false,
  labelIds: [],
  subtasks: [],
  seriesId: null,
  createdAt: NOW,
  updatedAt: NOW,
  completedAt: null,
  sortOrder: null,
};
const series = {
  id: "s1",
  title: "Gym",
  priority: "none",
  labelIds: [],
  subtaskTemplate: [],
  recurrence: { frequency: "daily", interval: 1 },
  startDate: NOW,
  allDay: false,
  active: true,
  createdAt: NOW,
  updatedAt: NOW,
};
const firstPath = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues[0]?.path.map(String).join(".");

describe("domain date fields (#548)", () => {
  it("accepts ISO datetimes with Z or an offset", () => {
    expect(TaskSchema.safeParse({ ...task, dueDate: "2026-12-18T09:00:00+01:00" }).success).toBe(
      true,
    );
    expect(TaskSeriesSchema.safeParse(series).success).toBe(true);
  });

  it.each([
    ["a word", "morgen"],
    ["a date without time", "2026-12-18"],
    ["a datetime without zone", "2026-12-18T10:00:00"],
    ["an impossible day", "2026-02-30T10:00:00.000Z"],
  ])("rejects a series start date that is %s", (_name, startDate) => {
    const result = TaskSeriesSchema.safeParse({ ...series, startDate });
    expect(result.success).toBe(false);
    expect(firstPath(result)).toBe("startDate");
  });

  it.each(["dueDate", "createdAt", "updatedAt", "completedAt"] as const)(
    "rejects a task whose %s is not an ISO datetime",
    (field) => {
      const result = TaskSchema.safeParse({ ...task, [field]: "next week" });
      expect(result.success).toBe(false);
      expect(firstPath(result)).toBe(field);
    },
  );

  it("rejects a label and settings with a broken date", () => {
    const label = { id: "l1", name: "work", color: LABEL_COLOR_HEXES[0], createdAt: "yesterday" };
    expect(firstPath(LabelSchema.safeParse(label))).toBe("createdAt");
    expect(firstPath(AppSettingsSchema.safeParse({ id: "app", statsSince: "1.12.2026" }))).toBe(
      "statsSince",
    );
  });

  it("keeps a series end date as a local day (YYYY-MM-DD) only", () => {
    const rule = { frequency: "daily", interval: 1 };
    expect(RecurrenceRuleSchema.safeParse({ ...rule, endDate: "2026-12-31" }).success).toBe(true);
    expect(RecurrenceRuleSchema.safeParse({ ...rule, endDate: null }).success).toBe(true);
    expect(RecurrenceRuleSchema.safeParse(rule).success).toBe(true);
    const full = RecurrenceRuleSchema.safeParse({ ...rule, endDate: "2026-12-31T00:00:00.000Z" });
    expect(firstPath(full)).toBe("endDate");
  });
});
