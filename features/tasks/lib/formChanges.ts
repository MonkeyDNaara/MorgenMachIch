import type { Priority, RecurrenceRule, Subtask } from "@/lib/types";

/** What the task and series forms hold and save. */
export type FormValues = {
  title: string;
  priority: Priority;
  notes: string;
  labelIds: string[];
  subtasks: Pick<Subtask, "title" | "done">[];
  dueDate: string;
  dueTime: string;
  allDay: boolean;
  /** null = no repeat. */
  recurrence: RecurrenceRule | null;
};

export const EMPTY_FORM: FormValues = {
  title: "",
  priority: "none",
  notes: "",
  labelIds: [],
  subtasks: [],
  dueDate: "",
  dueTime: "",
  allDay: false,
  recurrence: null,
};

/** Only what counts for the chosen frequency: the builder keeps the fields of the others. */
function ruleSnapshot(rule: RecurrenceRule) {
  const base = [rule.frequency, rule.interval, rule.endDate ?? null];
  if (rule.frequency === "weekly") return [...base, [...(rule.daysOfWeek ?? [])].sort()];
  if (rule.frequency === "monthly") {
    return rule.monthlyMode === "nthWeekday"
      ? [...base, "nthWeekday", rule.nthWeekday?.n ?? 1, rule.nthWeekday?.weekday ?? 1]
      : [...base, "dayOfMonth", rule.dayOfMonth ?? 1];
  }
  return base;
}

/**
 * The form as text, to compare it with the state it was opened in (#626). Two forms that would
 * save the same give the same text: label order, spaces around a text and the time of an
 * all-day task don't count, so a change taken back by hand is no change.
 */
export function formSnapshot(values: FormValues): string {
  return JSON.stringify([
    values.title.trim(),
    values.priority,
    values.notes.trim(),
    [...values.labelIds].sort(),
    values.subtasks.map(({ title, done }) => [title, done]),
    values.dueDate,
    values.allDay ? "" : values.dueTime,
    values.allDay,
    values.recurrence && ruleSnapshot(values.recurrence),
  ]);
}
