/**
 * Body limit of the backup import (`PUT /api/v1/backup`, #460 / #544), shared by the server
 * and the import screen (#553), which refuses a bigger file before sending it.
 */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/**
 * What one account may hold (#657); deleted rows have limits of their own (`DELETED_MAX`). `textBytes` is the UTF-8 size of the
 * titles, subtasks and notes of its tasks and series together, `labelLinks` the labels on each of its
 * tasks and series added up.
 */
export const ACCOUNT_MAX = {
  tasks: 5_000,
  subtasks: 20_000,
  taskSeries: 500,
  labels: 200,
  labelLinks: 20_000,
  textBytes: 5 * 1024 * 1024,
} as const;

/**
 * How much of what was deleted in the last 30 days is kept for Undo and the changes feed (#664), in
 * the same units. Nothing is refused above it: the next write that adds something removes the oldest
 * deleted rows for good (`trimDeleted`).
 */
export const DELETED_MAX = {
  tasks: 1_000,
  subtasks: 5_000,
  taskSeries: 100,
  labels: 200,
  labelLinks: 5_000,
  textBytes: 2 * 1024 * 1024,
} as const satisfies Record<keyof typeof ACCOUNT_MAX, number>;

/**
 * What an account may hold on its dashboard (#674). `entries` and `textBytes` (UTF-8 size of titles and
 * bodies) are for reviews, learning entries, important items and notes together. `decidedItems` is how
 * many decided suggestions and waiting items are kept: nothing is refused above it, a decision removes
 * the oldest ones.
 */
export const DASHBOARD_MAX = {
  entries: 5_000,
  textBytes: 5 * 1024 * 1024,
  decidedItems: 500,
} as const;

/** Rows a training file may have to be imported (#636); its size limit is `MAX_IMPORT_BYTES`. */
export const TRAINING_IMPORT_MAX = { trainings: 500, exercises: 500, workouts: 5_000 } as const;

/**
 * Items per task (and per series in a backup file) that come in through the API or a file (#651).
 * Every list in a request schema needs a limit: Zod checks it before the items, and describing
 * the problems of each item costs far more memory than the body itself. Not in `TaskSchema`, which
 * also reads stored rows: a task above the limit would disappear from the app.
 */
export const TASK_SUBTASKS_MAX = 500;
export const TASK_LABELS_MAX = 200;

/**
 * Longest texts that come in through the API or a file (#656), in characters as JavaScript
 * counts them. Like the list sizes not in `TaskSchema` and `LabelSchema`: longer texts that are
 * already stored are still shown and exported.
 */
export const TASK_TITLE_MAX = 500;
export const LABEL_NAME_MAX = 100;

/** The message for a text above `max`, the same in the API, the file check and the forms. */
export const atMostCharacters = (max: number): string => `At most ${max} characters`;
