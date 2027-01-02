import { z } from "zod";
import {
  atMostCharacters,
  LABEL_NAME_MAX,
  TASK_LABELS_MAX,
  TASK_SUBTASKS_MAX,
  TASK_TITLE_MAX,
} from "@/lib/constants/limits";
import { isOnlyControlCharacters, removeControlCharacters } from "@/lib/domain/controlCharacters";
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  IsoDateTimeSchema,
  LabelSchema,
  SubtaskSchema,
  TaskSchema,
  TaskSeriesSchema,
  type AppSettings,
  type Label,
  type Task,
  type TaskSeries,
} from "@/lib/types";
import { BackupDashboardEntrySchema, type BackupDashboardEntry } from "@/lib/types/dashboard";

/** Identifies a file as one of this app's backups, so importing (#162)
 * can reject an unrelated JSON file with a clear message. */
export const BACKUP_APP_NAME = "morgenmachich";

/** Bump when the backup shape changes in a way old files can't satisfy,
 * and teach the importer to migrate (or reject) the older versions.
 * v2 (#226) adds `settings`; v1 files import with default settings.
 * v3 (#75) adds `sortOrder` on tasks; older files import with `null`
 * (the schema's default), i.e. the Backlog keeps its priority → age order.
 * v4 (#426) adds `dashboardEntries`; importing an older file keeps the account's entries. */
export const BACKUP_VERSION = 4;

export type BackupData = {
  tasks: Task[];
  taskSeries: TaskSeries[];
  labels: Label[];
  settings: AppSettings;
  /** Reviews, learning, notes and important items; missing in files before v4. */
  dashboardEntries?: BackupDashboardEntry[];
};

export type BackupFile = {
  app: typeof BACKUP_APP_NAME;
  version: number;
  exportedAt: string;
  data: BackupData;
};

/** Wraps app data in the versioned envelope that gets written to disk. */
export function buildBackup(data: BackupData, now: Date = new Date()): BackupFile {
  return {
    app: BACKUP_APP_NAME,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data,
  };
}

/** Without indentation, so that as much data as possible fits under the import limit (#662). */
export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup);
}

/** e.g. "morgenmachich-backup-2026-09-30.json", dated in local time so it
 * matches the day the user sees on their own clock. An optional label is
 * slotted in before the date ("morgenmachich-backup-before-import-...")
 * so a safety backup is easy to tell apart from a regular export. */
export function backupFileName(now: Date = new Date(), label?: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${BACKUP_APP_NAME}-backup-${label ? `${label}-` : ""}${date}.json`;
}

/* ── Legacy dates (#548) ── */

const DATETIME_FIELDS = {
  tasks: ["dueDate", "createdAt", "updatedAt", "completedAt"],
  taskSeries: ["startDate", "createdAt", "updatedAt"],
  labels: ["createdAt"],
} as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A timestamp from an older file as `toISOString()`; strict values and non-dates stay as they are. */
function normaliseDateTime(value: unknown): unknown {
  if (typeof value !== "string" || IsoDateTimeSchema.safeParse(value).success) return value;
  const time = Date.parse(value);
  return Number.isNaN(time) ? value : new Date(time).toISOString();
}

/** A full ISO series end date from older data → its written day (what `parseDateOnly` read). */
function normaliseEndDate(value: unknown): unknown {
  if (typeof value !== "string" || DAY.test(value)) return value;
  const day = value.slice(0, 10);
  return DAY.test(day) && !Number.isNaN(Date.parse(value)) ? day : value;
}

function withDates(row: unknown, fields: readonly string[]): unknown {
  if (!isRecord(row)) return row;
  const next: Record<string, unknown> = { ...row };
  for (const field of fields) if (field in next) next[field] = normaliseDateTime(next[field]);
  if (isRecord(next.recurrence) && "endDate" in next.recurrence) {
    next.recurrence = {
      ...next.recurrence,
      endDate: normaliseEndDate(next.recurrence.endDate),
    };
  }
  return next;
}

/**
 * The domain schemas are strict about dates (#548), but files written by older versions may
 * hold looser forms (`+0200`, a date without time, a full ISO series end date). Those are
 * rewritten into the strict form before validation; anything that isn't a date at all is left
 * alone so the row check names the field. Row by row, so a file that is refused early isn't
 * copied as a whole (#651).
 */
function* normaliseLegacyDates(kind: keyof typeof DATETIME_FIELDS, rows: unknown[]) {
  for (const row of rows) yield withDates(row, DATETIME_FIELDS[kind]);
}

export type BackupParseResult = { ok: true; backup: BackupFile } | { ok: false; errors: string[] };

/** Cap on listed problems so a badly broken file doesn't produce a wall of
 * text; the last entry says that there are more. */
const MAX_ERRORS = 20;

/** Longest title shown in a message: a refused one can be as long as the file (#656). */
const MESSAGE_TITLE_MAX = 80;

/** Takes the place of a title or label name that the removal of control characters empties. */
const UNTITLED = "Untitled";

/**
 * A text of a file without the control characters that the API refuses (#665): a stored text may
 * hold some, and nobody could find them in the file. Its limits count what is left.
 */
const withoutControl = (schema: z.ZodString) =>
  z.string().transform(removeControlCharacters).pipe(schema);

/** The same for a required text, which the removal must never empty: the file would be refused. */
const requiredWithoutControl = (schema: z.ZodString) =>
  z
    .string()
    .transform((text) => (isOnlyControlCharacters(text) ? UNTITLED : removeControlCharacters(text)))
    .pipe(schema);

/**
 * A required text of a dashboard entry: such a text takes no blank one either, so `Untitled` also
 * stands where the removal leaves only spaces or line breaks. A blank text of the file stays one.
 */
const filledWithoutControl = (schema: z.ZodString) =>
  z
    .string()
    .transform((text) => {
      const rest = removeControlCharacters(text);
      return rest.trim() === "" && text.trim() !== "" ? UNTITLED : rest;
    })
    .pipe(schema);

/** A list of subtasks or template items; one whose title the removal would empty is left out. */
const withoutEmptied = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (items) =>
      Array.isArray(items)
        ? items.filter(
            (item) =>
              !(isRecord(item) && typeof item.title === "string") ||
              !isOnlyControlCharacters(item.title),
          )
        : items,
    schema,
  );

/** Rows of a file, with limits that stored rows don't have (#651, #656, see `TASK_SUBTASKS_MAX`). */
const BackupTitleSchema = requiredWithoutControl(
  TaskSchema.shape.title.max(TASK_TITLE_MAX, atMostCharacters(TASK_TITLE_MAX)),
);
const BackupNotesSchema = withoutControl(z.string()).optional();
const BackupTaskSchema = TaskSchema.extend({
  title: BackupTitleSchema,
  notes: BackupNotesSchema,
  labelIds: TaskSchema.shape.labelIds.max(TASK_LABELS_MAX),
  subtasks: withoutEmptied(
    z.array(SubtaskSchema.extend({ title: BackupTitleSchema })).max(TASK_SUBTASKS_MAX),
  ),
});
const BackupSeriesSchema = TaskSeriesSchema.extend({
  title: BackupTitleSchema,
  notes: BackupNotesSchema,
  labelIds: TaskSeriesSchema.shape.labelIds.max(TASK_LABELS_MAX),
  subtaskTemplate: withoutEmptied(
    z.array(z.object({ title: BackupTitleSchema })).max(TASK_SUBTASKS_MAX),
  ),
});
const BackupLabelSchema = LabelSchema.extend({
  name: requiredWithoutControl(
    LabelSchema.shape.name.max(LABEL_NAME_MAX, atMostCharacters(LABEL_NAME_MAX)),
  ),
});

const BackupEntrySchema = BackupDashboardEntrySchema.extend({
  title: filledWithoutControl(BackupDashboardEntrySchema.shape.title.unwrap()).nullable(),
  body: filledWithoutControl(BackupDashboardEntrySchema.shape.body),
});

type RowSchema<T> = {
  safeParse(
    value: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
};

function shorten(title: string): string {
  return title.length > MESSAGE_TITLE_MAX ? `${title.slice(0, MESSAGE_TITLE_MAX)}…` : title;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates every row of one collection against its Zod schema and
 * checks ids are unique. Problems are pushed onto `errors`; only rows
 * that pass are returned (the caller rejects the file if any failed).
 * Stops once there are more problems than `capErrors` lists (#651). */
export function validateRows<T extends { id: string }>(
  kind: string,
  rows: Iterable<unknown>,
  schema: RowSchema<T>,
  errors: string[],
): T[] {
  const valid: T[] = [];
  const seenIds = new Set<string>();

  let position = 0;
  for (const row of rows) {
    if (errors.length > MAX_ERRORS) break;
    position++;
    const result = schema.safeParse(row);
    const title =
      isRecord(row) && typeof row.title === "string" ? ` ("${shorten(row.title)}")` : "";
    const name = `${kind} #${position}${title}`;

    if (!result.success) {
      const issue = result.error.issues[0];
      const where = issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ` : "";
      errors.push(`${name} is invalid — ${where}${issue.message}`);
      continue;
    }
    if (seenIds.has(result.data.id)) {
      errors.push(`${name} has a duplicate id (${result.data.id}).`);
      continue;
    }
    seenIds.add(result.data.id);
    valid.push(result.data);
  }

  return valid;
}

export function capErrors(errors: string[]): string[] {
  if (errors.length <= MAX_ERRORS) return errors;
  return [...errors.slice(0, MAX_ERRORS), "…and more problems."];
}

/**
 * Parses and validates the text of a backup file (#162). All-or-nothing:
 * the result is either a fully valid backup or a list of what is wrong —
 * never a partial one, so a half-broken backup can't be half-restored.
 *
 * Checks, in order: valid JSON -> our envelope (app name, supported
 * version) -> older date forms normalised (#548) -> every row against its
 * Zod schema, with unique ids and without control characters (#665) ->
 * references (every labelIds entry exists in the file's labels; every
 * non-null seriesId exists in the file's series).
 */
export function parseBackup(text: string): BackupParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["This file isn't valid JSON."] };
  }

  if (!isRecord(raw) || raw.app !== BACKUP_APP_NAME) {
    return { ok: false, errors: ["This doesn't look like a MorgenMachIch backup file."] };
  }

  const { version } = raw;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { ok: false, errors: ["The backup has a missing or invalid format version."] };
  }
  if (version > BACKUP_VERSION) {
    return {
      ok: false,
      errors: [
        `This backup was made by a newer version of MorgenMachIch (backup format v${version}); this version understands up to v${BACKUP_VERSION}.`,
      ],
    };
  }

  const { exportedAt, data } = raw;
  if (typeof exportedAt !== "string") {
    return { ok: false, errors: ["The backup is missing its export date."] };
  }
  if (
    !isRecord(data) ||
    !Array.isArray(data.tasks) ||
    !Array.isArray(data.taskSeries) ||
    !Array.isArray(data.labels)
  ) {
    return { ok: false, errors: ["The backup is missing its tasks, series or labels lists."] };
  }

  const errors: string[] = [];

  // v1 backups predate settings (#226): restore them with the defaults.
  let settings: AppSettings = DEFAULT_APP_SETTINGS;
  if (version >= 2) {
    const result = AppSettingsSchema.safeParse(withDates(data.settings, ["statsSince"]));
    if (result.success) settings = result.data;
    else errors.push("The backup's settings are missing or invalid.");
  }

  const tasks = validateRows<Task>(
    "Task",
    normaliseLegacyDates("tasks", data.tasks),
    BackupTaskSchema,
    errors,
  );
  const taskSeries = validateRows<TaskSeries>(
    "Series",
    normaliseLegacyDates("taskSeries", data.taskSeries),
    BackupSeriesSchema,
    errors,
  );
  const labels = validateRows<Label>(
    "Label",
    normaliseLegacyDates("labels", data.labels),
    BackupLabelSchema,
    errors,
  );

  // Missing (files before v4, #426) stays undefined: the import then keeps the account's entries.
  let dashboardEntries: BackupDashboardEntry[] | undefined;
  if (Array.isArray(data.dashboardEntries)) {
    dashboardEntries = validateRows<BackupDashboardEntry>(
      "Dashboard entry",
      data.dashboardEntries,
      BackupEntrySchema,
      errors,
    );
    const days = new Set<string>();
    for (const { kind, date } of dashboardEntries) {
      if (kind !== "review" && kind !== "learning") continue;
      const day = `${kind}|${date}`;
      if (days.has(day)) errors.push(`There is more than one ${kind} entry for ${date}.`);
      days.add(day);
    }
  } else if (data.dashboardEntries !== undefined) {
    errors.push("The backup's dashboard entries are invalid.");
  }

  // Reference checks only make sense against rows that are themselves
  // valid; rows already reported above are not double-counted.
  const labelIds = new Set(labels.map((label) => label.id));
  const seriesIds = new Set(taskSeries.map((series) => series.id));

  for (const task of tasks) {
    const missing = task.labelIds.filter((id) => !labelIds.has(id));
    if (missing.length > 0) {
      errors.push(
        `Task "${task.title}" refers to ${missing.length} label(s) that aren't in the file.`,
      );
    }
    if (task.seriesId !== null && !seriesIds.has(task.seriesId)) {
      errors.push(`Task "${task.title}" belongs to a recurring series that isn't in the file.`);
    }
  }
  for (const series of taskSeries) {
    const missing = series.labelIds.filter((id) => !labelIds.has(id));
    if (missing.length > 0) {
      errors.push(
        `Series "${series.title}" refers to ${missing.length} label(s) that aren't in the file.`,
      );
    }
  }

  if (errors.length > 0) return { ok: false, errors: capErrors(errors) };

  return {
    ok: true,
    backup: {
      app: BACKUP_APP_NAME,
      version,
      exportedAt,
      data: { tasks, taskSeries, labels, settings, ...(dashboardEntries && { dashboardEntries }) },
    },
  };
}
