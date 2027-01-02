import { TASK_TITLE_MAX } from "@/lib/constants/limits";
import { removeControlCharacters, textToSave } from "@/lib/domain/controlCharacters";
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
 * save the same give the same text: label order, spaces around a text, control characters and the
 * time of an all-day task don't count, so a change taken back by hand is no change.
 */
export function formSnapshot(values: FormValues): string {
  return JSON.stringify([
    textToSave(values.title),
    values.priority,
    textToSave(values.notes),
    [...values.labelIds].sort(),
    values.subtasks.map(({ title, done }) => [removeControlCharacters(title), done]),
    values.dueDate,
    values.allDay ? "" : values.dueTime,
    values.allDay,
    values.recurrence && ruleSnapshot(values.recurrence),
  ]);
}

type Texts = { title: string; subtasks: Pick<Subtask, "title" | "done">[] };

/**
 * Which of the two length-limited fields a save sends (#656): all but a longer text from before the
 * limit that is still as loaded, which would otherwise block every other change. `stored` is null
 * for a new task.
 */
export function textsToSave(form: Texts, stored: Texts | null) {
  const list = ({ subtasks }: Texts) =>
    JSON.stringify(subtasks.map((subtask) => [subtask.title, subtask.done]));
  const longTitle = textToSave(form.title).length > TASK_TITLE_MAX;
  const longSubtask = form.subtasks.some(
    (subtask) => removeControlCharacters(subtask.title).length > TASK_TITLE_MAX,
  );
  const title = !longTitle || form.title !== stored?.title;
  const subtasks = !longSubtask || stored === null || list(form) !== list(stored);
  return { title, subtasks, tooLong: (title && longTitle) || (subtasks && longSubtask) };
}
