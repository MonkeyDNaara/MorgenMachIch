import { describe, expect, it } from "vitest";
import {
  EMPTY_FORM,
  formSnapshot,
  textsToSave,
  type FormValues,
} from "@/features/tasks/lib/formChanges";
import type { RecurrenceRule } from "@/lib/types";

const form = (values: Partial<FormValues> = {}) => formSnapshot({ ...EMPTY_FORM, ...values });
const rule = (values: Partial<RecurrenceRule>) =>
  form({ recurrence: { frequency: "weekly", interval: 1, daysOfWeek: [1], ...values } });

describe("formSnapshot (#626)", () => {
  it.each<[string, Partial<FormValues>]>([
    ["title", { title: "Call mom" }],
    ["priority", { priority: "high" }],
    ["notes", { notes: "Bring cake" }],
    ["label", { labelIds: ["a"] }],
    ["subtask", { subtasks: [{ title: "One", done: false }] }],
    ["date", { dueDate: "2026-12-30" }],
    ["time", { dueTime: "09:00" }],
    ["all day", { allDay: true }],
    ["repeat", { recurrence: { frequency: "daily", interval: 1 } }],
  ])("sees a changed %s", (_field, values) => {
    expect(form(values)).not.toBe(form());
  });

  it("sees a ticked, renamed or moved subtask", () => {
    const [one, two] = [
      { title: "One", done: false },
      { title: "Two", done: false },
    ];
    const before = form({ subtasks: [one, two] });
    expect(form({ subtasks: [{ ...one, done: true }, two] })).not.toBe(before);
    expect(form({ subtasks: [{ ...one, title: "1" }, two] })).not.toBe(before);
    expect(form({ subtasks: [two, one] })).not.toBe(before);
  });

  it("ignores what would be saved the same", () => {
    expect(form({ title: " Call mom " })).toBe(form({ title: "Call mom" }));
    expect(form({ labelIds: ["b", "a"] })).toBe(form({ labelIds: ["a", "b"] }));
    expect(form({ allDay: true, dueTime: "09:00" })).toBe(form({ allDay: true }));
  });

  it("compares a rule by what counts for its frequency", () => {
    expect(rule({ monthlyMode: "dayOfMonth", dayOfMonth: 5 })).toBe(rule({}));
    expect(rule({ endDate: null })).toBe(rule({}));
    expect(rule({ daysOfWeek: [1, 3] })).not.toBe(rule({}));
    expect(rule({ interval: 2 })).not.toBe(rule({}));
    expect(rule({ endDate: "2027-01-31" })).not.toBe(rule({}));
    const monthly = (values: Partial<RecurrenceRule>) => rule({ frequency: "monthly", ...values });
    expect(monthly({ monthlyMode: "dayOfMonth", dayOfMonth: 5 })).not.toBe(
      monthly({ monthlyMode: "dayOfMonth", dayOfMonth: 6 }),
    );
    expect(monthly({ monthlyMode: "nthWeekday", nthWeekday: { n: 1, weekday: 2 } })).not.toBe(
      monthly({ monthlyMode: "nthWeekday", nthWeekday: { n: -1, weekday: 2 } }),
    );
  });
});

describe("control characters (#665)", () => {
  it("are no change, because they aren't saved", () => {
    const clean = { title: "Call mom", notes: "Cake", subtasks: [{ title: "One", done: false }] };
    const pasted = {
      title: "\u0001 Call mom",
      notes: "Ca\u0002ke",
      subtasks: [{ title: "One\u0003", done: false }],
    };
    expect(form(pasted)).toBe(form(clean));
  });

  it("don't count for the limit", () => {
    const fits = `${"x".repeat(500)}\u0001`;
    const texts = { title: fits, subtasks: [{ title: fits, done: false }] };
    expect(textsToSave(texts, null)).toEqual({ title: true, subtasks: true, tooLong: false });
  });

  it("leave a stored longer text as it is when nothing of it changed", () => {
    const long = `${"x".repeat(501)}\u0001`;
    const stored = { title: long, subtasks: [{ title: long, done: false }] };
    expect(textsToSave(stored, stored)).toEqual({ title: false, subtasks: false, tooLong: false });
  });
});
