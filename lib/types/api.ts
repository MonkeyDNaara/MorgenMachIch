import {
  atMostCharacters,
  LABEL_NAME_MAX,
  TASK_LABELS_MAX,
  TASK_SUBTASKS_MAX,
  TASK_TITLE_MAX,
} from "@/lib/constants/limits";
import { hasControlCharacter, NO_CONTROL_CHARACTERS } from "@/lib/domain/controlCharacters";
import { z } from "zod";
import {
  ExerciseKindSchema,
  ExerciseNameSchema,
  NewExerciseSchema,
  NewTrainingSchema,
  NewWorkoutSchema,
  TRAINING_EXERCISES_MAX,
  TrainingExerciseSchema,
  TrainingSchema,
  WorkoutSetSchema,
  WorkoutStatusSchema,
  WORKOUT_SETS_MAX,
} from "@/lib/types/training";
import {
  AppSettingsSchema,
  LabelSchema,
  NewLabelSchema,
  PrioritySchema,
  TaskSchema,
  TaskStatusSchema,
  type NewTask,
  type Subtask,
  type Task,
} from "@/lib/types";

/**
 * Request bodies of `/api/v1` (#310), built from the domain schemas in `lib/types`.
 * Pure, so the client migration (#314) and the OpenAPI document (#311) share them.
 *
 * Every body schema is `.strict()`: fields the server owns (`id`, `userId`, `source`,
 * timestamps, derived state) are a 422 instead of being silently ignored.
 */

/** `PATCH /api/v1/settings` — any subset of the user's settings. */
export const SettingsPatchBodySchema = AppSettingsSchema.pick({ statsSince: true, timeZone: true })
  .partial()
  .strict();
export type SettingsPatchBody = z.infer<typeof SettingsPatchBodySchema>;

/**
 * A text with the limit of #656 and without control characters (#665). Not in `TaskSchema` and
 * `LabelSchema`: a stored text that breaks a rule is still shown and exported.
 */
const textBody = (schema: z.ZodString, max: number) =>
  schema
    .max(max, atMostCharacters(max))
    .refine((text) => !hasControlCharacter(text), NO_CONTROL_CHARACTERS);

/** Titles of tasks, series and subtasks, and label names. */
const TitleBodySchema = textBody(TaskSchema.shape.title, TASK_TITLE_MAX);
const LabelNameBodySchema = textBody(LabelSchema.shape.name, LABEL_NAME_MAX);

/** `POST /api/v1/labels` (#457) — name and one of the 12 palette colors. */
export const LabelCreateBodySchema = NewLabelSchema.extend({ name: LabelNameBodySchema }).strict();
export type LabelCreateBody = z.infer<typeof LabelCreateBodySchema>;

/** `PATCH /api/v1/labels/{id}` — rename and/or recolor. */
export const LabelPatchBodySchema = LabelCreateBodySchema.partial();
export type LabelPatchBody = z.infer<typeof LabelPatchBodySchema>;

/** Longest task / series note the API takes (#544) — about 1,500 words of Markdown. */
export const NOTES_MAX = 10_000;
const NotesBodySchema = textBody(z.string(), NOTES_MAX);

/** Most names one `ensure` call may send (a quick-add line or an agent's label set). */
export const MAX_ENSURE_NAMES = 50;

/** `POST /api/v1/labels/ensure` — labels for these names, creating the missing ones (#283). */
export const LabelEnsureBodySchema = z
  .object({ names: z.array(LabelNameBodySchema).min(1).max(MAX_ENSURE_NAMES) })
  .strict();
export type LabelEnsureBody = z.infer<typeof LabelEnsureBodySchema>;

/**
 * Due dates over the API (#458): ISO 8601 with an offset or `Z`, like `updatedSince` — a
 * datetime without a zone would depend on the server. The app itself writes `toISOString()`.
 */
const DueDateSchema = z.iso.datetime({ offset: true }).nullable();

/** A subtask in a create body: the server assigns the id. */
const SubtaskCreateSchema = z
  .object({ title: TitleBodySchema, done: z.boolean().default(false) })
  .strict();

/** A subtask in a patch body: the list replaces the old one; a sent `id` is kept. */
const SubtaskPatchSchema = SubtaskCreateSchema.extend({ id: z.string().min(1).optional() });

/**
 * `POST /api/v1/tasks` — only `title` is required, the rest has the drawer's defaults.
 * `seriesId`, `status`, `sortOrder` and timestamps are refused: occurrences belong to their
 * series, a new task is open and lands at the bottom of the Backlog.
 */
export const TaskCreateBodySchema = z
  .object({
    title: TitleBodySchema,
    notes: NotesBodySchema.optional(),
    priority: PrioritySchema.default("none"),
    dueDate: DueDateSchema.default(null),
    allDay: z.boolean().default(false),
    labelIds: z.array(z.string()).max(TASK_LABELS_MAX).default([]),
    subtasks: z.array(SubtaskCreateSchema).max(TASK_SUBTASKS_MAX).default([]),
  })
  .strict();
export type TaskCreateBody = z.infer<typeof TaskCreateBodySchema>;

/** `PATCH /api/v1/tasks/{id}` — any subset; `completedAt` follows `status` on the server. */
export const TaskPatchBodySchema = z
  .object({
    title: TitleBodySchema,
    notes: NotesBodySchema,
    status: TaskStatusSchema,
    priority: PrioritySchema,
    dueDate: DueDateSchema,
    allDay: z.boolean(),
    labelIds: z.array(z.string()).max(TASK_LABELS_MAX),
    subtasks: z.array(SubtaskPatchSchema).max(TASK_SUBTASKS_MAX),
  })
  .partial()
  .strict();
export type TaskPatchBody = z.infer<typeof TaskPatchBodySchema>;

/** `POST /api/v1/tasks/{id}/reorder` — the Backlog move (#75) between two neighbours. */
export const TaskReorderBodySchema = z
  .object({ prevId: z.string().nullable(), nextId: z.string().nullable() })
  .strict();
export type TaskReorderBody = z.infer<typeof TaskReorderBodySchema>;

function toSubtasks(list: { id?: string; title: string; done: boolean }[]): Subtask[] {
  return list.map(({ id, title, done }) => ({ id: id ?? crypto.randomUUID(), title, done }));
}

/** A parsed create body → the service input (`NewTask`), with fresh subtask ids. */
export function newTaskFromBody(body: TaskCreateBody): NewTask {
  return { ...body, subtasks: toSubtasks(body.subtasks), seriesId: null };
}

/** A parsed patch body → the service patch; subtasks without an id get a fresh one. */
export function taskPatchFromBody(body: TaskPatchBody): Partial<Task> {
  const { subtasks, ...rest } = body;
  return subtasks === undefined ? rest : { ...rest, subtasks: toSubtasks(subtasks) };
}

/* ── Series (#459) ── */

/** Upper bounds of a series body (#459, Niko 2026-12-11). */
export const SERIES_INTERVAL_MAX = 99;
export const SERIES_SUBTASKS_MAX = 50;
export const SERIES_LABELS_MAX = 50;

/**
 * The recurrence rule over the API: strict, with an upper bound on `interval`, unique
 * `daysOfWeek` and `endDate` as a local day (`YYYY-MM-DD`, what `parseDateOnly` reads).
 * The domain rules (weekly needs a day, monthly needs a mode …) run in the service, which
 * parses with `RecurrenceRuleSchema`.
 */
const SeriesRecurrenceBodySchema = z
  .object({
    frequency: z.enum(["daily", "weekly", "monthly"]),
    interval: z.number().int().min(1).max(SERIES_INTERVAL_MAX),
    daysOfWeek: z
      .array(z.number().int().min(0).max(6))
      .max(7)
      .refine((days) => new Set(days).size === days.length, {
        message: "Each day of the week only once",
      })
      .optional(),
    monthlyMode: z.enum(["dayOfMonth", "nthWeekday"]).optional(),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
    nthWeekday: z
      .object({ n: z.number().int(), weekday: z.number().int().min(0).max(6) })
      .strict()
      .optional(),
    endDate: z.iso.date().nullable().optional(),
  })
  .strict();

const SubtaskTemplateBodySchema = z
  .array(z.object({ title: TitleBodySchema }).strict())
  .max(SERIES_SUBTASKS_MAX);
const SeriesLabelIdsBodySchema = z.array(z.string()).max(SERIES_LABELS_MAX);

/**
 * `POST /api/v1/series` — `title`, `recurrence` and `startDate` (ISO with offset or `Z`, the
 * first occurrence) are required; the rest has the drawer's defaults. Ids and timestamps are
 * the server's. Without a saved time zone the service answers 422 with the path `timeZone`.
 */
export const SeriesCreateBodySchema = z
  .object({
    title: TitleBodySchema,
    notes: NotesBodySchema.optional(),
    priority: PrioritySchema.default("none"),
    labelIds: SeriesLabelIdsBodySchema.default([]),
    subtaskTemplate: SubtaskTemplateBodySchema.default([]),
    recurrence: SeriesRecurrenceBodySchema,
    startDate: z.iso.datetime({ offset: true }),
    allDay: z.boolean().default(false),
    active: z.boolean().default(true),
  })
  .strict();
export type SeriesCreateBody = z.infer<typeof SeriesCreateBodySchema>;

/**
 * `PATCH /api/v1/series/{id}` — any subset, at least one field (an empty body would
 * otherwise take the regenerate path). Only `active` = pause / resume; anything else edits
 * the template and regenerates the upcoming open occurrences (see `isPauseOnly`).
 */
export const SeriesPatchBodySchema = z
  .object({
    title: TitleBodySchema,
    notes: NotesBodySchema,
    priority: PrioritySchema,
    labelIds: SeriesLabelIdsBodySchema,
    subtaskTemplate: SubtaskTemplateBodySchema,
    recurrence: SeriesRecurrenceBodySchema,
    startDate: z.iso.datetime({ offset: true }),
    allDay: z.boolean(),
    active: z.boolean(),
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Send at least one field" });
export type SeriesPatchBody = z.infer<typeof SeriesPatchBodySchema>;

/** A patch with nothing but `active` pauses or resumes; occurrences stay untouched. */
export function isPauseOnly(body: SeriesPatchBody): boolean {
  const keys = Object.keys(body);
  return keys.length === 1 && keys[0] === "active";
}

/** `DELETE /api/v1/series/{id}?occurrences=` — required, no hidden default (#148). */
export const SeriesDeleteQuerySchema = z.object({
  occurrences: z.enum(["keep", "upcoming", "all"], {
    error: "Choose keep, upcoming or all",
  }),
});

/* ── Backup and data (#460) ── */

/** `DELETE /api/v1/data?confirm=delete-all-data` — the value guards a mistyped curl. */
export const DataDeleteQuerySchema = z.object({
  confirm: z.literal("delete-all-data", {
    error: "Send confirm=delete-all-data to delete all data",
  }),
});

/* ── Training (#508) ── */

/** `POST /api/v1/exercises` — `kind` defaults to `strength`. */
export const ExerciseCreateBodySchema = NewExerciseSchema.strict();
export type ExerciseCreateBody = z.infer<typeof ExerciseCreateBodySchema>;

/** `PATCH /api/v1/exercises/{id}` — rename and/or change the kind; at least one field. */
export const ExercisePatchBodySchema = z
  .object({ name: ExerciseNameSchema, kind: ExerciseKindSchema })
  .partial()
  .strict()
  .refine((patch) => patch.name !== undefined || patch.kind !== undefined, {
    message: "Send name and/or kind",
  });
export type ExercisePatchBody = z.infer<typeof ExercisePatchBodySchema>;

/** `POST /api/v1/exercises/ensure` — exercises for these names, creating the missing ones. */
export const ExerciseEnsureBodySchema = z
  .object({
    names: z.array(ExerciseNameSchema).min(1).max(MAX_ENSURE_NAMES),
    kind: ExerciseKindSchema.optional(),
  })
  .strict();
export type ExerciseEnsureBody = z.infer<typeof ExerciseEnsureBodySchema>;

/** A set in a workout body: only the slot and the exercise are required. */
const WorkoutSetBodySchema = z
  .object({
    exerciseId: WorkoutSetSchema.shape.exerciseId,
    round: WorkoutSetSchema.shape.round,
    position: WorkoutSetSchema.shape.position,
    reps: WorkoutSetSchema.shape.reps.default(null),
    weightKg: WorkoutSetSchema.shape.weightKg.default(null),
    durationS: WorkoutSetSchema.shape.durationS.default(null),
    distanceM: WorkoutSetSchema.shape.distanceM.default(null),
  })
  .strict();

const workoutField = NewWorkoutSchema.shape;

/**
 * `POST /api/v1/workouts` (#509) — a new draft: `date` and `format` are required, the rest
 * defaults to `null` / no sets. `status`, `completedAt`, ids and timestamps are the server's.
 * Two sets in the same round and position are refused by the service (path `sets`).
 */
export const WorkoutCreateBodySchema = z
  .object({
    date: workoutField.date,
    format: workoutField.format,
    title: workoutField.title.default(null),
    workS: workoutField.workS.default(null),
    restS: workoutField.restS.default(null),
    rounds: workoutField.rounds.default(null),
    durationMin: workoutField.durationMin.default(null),
    notes: workoutField.notes.default(null),
    sets: z.array(WorkoutSetBodySchema).max(WORKOUT_SETS_MAX).default([]),
  })
  .strict();
export type WorkoutCreateBody = z.infer<typeof WorkoutCreateBodySchema>;

/**
 * `PATCH /api/v1/workouts/{id}` — any subset, at least one field. Given `sets` replace all
 * sets (the autosave sends the whole list); a completed workout stays completed.
 */
export const WorkoutPatchBodySchema = z
  .object({
    date: workoutField.date,
    format: workoutField.format,
    title: workoutField.title,
    workS: workoutField.workS,
    restS: workoutField.restS,
    rounds: workoutField.rounds,
    durationMin: workoutField.durationMin,
    notes: workoutField.notes,
    sets: z.array(WorkoutSetBodySchema).max(WORKOUT_SETS_MAX),
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Send at least one field" });
export type WorkoutPatchBody = z.infer<typeof WorkoutPatchBodySchema>;

/**
 * `POST /api/v1/workouts/{id}/complete` (#559) — the local day the training counts for. The
 * whole body is optional; without a `date` the workout keeps its day.
 */
export const WorkoutCompleteBodySchema = z.object({ date: workoutField.date.optional() }).strict();

/** `GET /api/v1/workouts?status=` — `draft` or `completed`; a typo is a 422 with the path. */
export const WorkoutStatusQuerySchema = z.object({ status: WorkoutStatusSchema.optional() });

/** An exercise in a training body: only the exercise is required; the list is the order. */
const TrainingExerciseBodySchema = z
  .object({
    exerciseId: TrainingExerciseSchema.shape.exerciseId,
    reps: TrainingExerciseSchema.shape.reps.default(null),
    weightKg: TrainingExerciseSchema.shape.weightKg.default(null),
  })
  .strict();

const trainingField = NewTrainingSchema.shape;
const trainingExercisesField = z.array(TrainingExerciseBodySchema).max(TRAINING_EXERCISES_MAX);

/**
 * `POST /api/v1/trainings` (#571) — `name` and `format` are required, the rest defaults to
 * `null` / no warm-up / no exercises. The service refuses a taken name and foreign exercises.
 */
export const TrainingCreateBodySchema = z
  .object({
    name: trainingField.name,
    format: trainingField.format,
    isWarmup: trainingField.isWarmup,
    workS: trainingField.workS.default(null),
    restS: trainingField.restS.default(null),
    rounds: trainingField.rounds.default(null),
    exercises: trainingExercisesField.default([]),
  })
  .strict();
export type TrainingCreateBody = z.infer<typeof TrainingCreateBodySchema>;

/** `PATCH /api/v1/trainings/{id}` — any subset, at least one; `exercises` replace the list. */
export const TrainingPatchBodySchema = z
  .object({
    name: trainingField.name,
    format: trainingField.format,
    // Without the default of a new training: Zod applies it to a missing field, also after
    // `.partial()`, so every patch would remove the mark (#615).
    isWarmup: TrainingSchema.shape.isWarmup,
    workS: trainingField.workS,
    restS: trainingField.restS,
    rounds: trainingField.rounds,
    exercises: trainingExercisesField,
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Send at least one field" });
export type TrainingPatchBody = z.infer<typeof TrainingPatchBodySchema>;

/** `POST /api/v1/trainings/{id}/start` — the local day; only the client knows it. */
export const TrainingStartBodySchema = z.object({ date: workoutField.date }).strict();
