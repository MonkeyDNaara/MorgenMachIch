import { z } from "zod";
import { ExerciseKindSchema, ExerciseNameSchema, NewExerciseSchema } from "@/lib/types/training";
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

/** `POST /api/v1/labels` (#457) — name and one of the 12 palette colors. */
export const LabelCreateBodySchema = NewLabelSchema.strict();
export type LabelCreateBody = z.infer<typeof LabelCreateBodySchema>;

/** `PATCH /api/v1/labels/{id}` — rename and/or recolor. */
export const LabelPatchBodySchema = NewLabelSchema.partial().strict();
export type LabelPatchBody = z.infer<typeof LabelPatchBodySchema>;

/** Most names one `ensure` call may send (a quick-add line or an agent's label set). */
export const MAX_ENSURE_NAMES = 50;

/** `POST /api/v1/labels/ensure` — labels for these names, creating the missing ones (#283). */
export const LabelEnsureBodySchema = z
  .object({ names: z.array(LabelSchema.shape.name).min(1).max(MAX_ENSURE_NAMES) })
  .strict();
export type LabelEnsureBody = z.infer<typeof LabelEnsureBodySchema>;

/**
 * Due dates over the API (#458): ISO 8601 with an offset or `Z`, like `updatedSince` — a
 * datetime without a zone would depend on the server. The app itself writes `toISOString()`.
 */
const DueDateSchema = z.iso.datetime({ offset: true }).nullable();

/** A subtask in a create body: the server assigns the id. */
const SubtaskCreateSchema = z
  .object({ title: TaskSchema.shape.title, done: z.boolean().default(false) })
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
    title: TaskSchema.shape.title,
    notes: z.string().optional(),
    priority: PrioritySchema.default("none"),
    dueDate: DueDateSchema.default(null),
    allDay: z.boolean().default(false),
    labelIds: z.array(z.string()).default([]),
    subtasks: z.array(SubtaskCreateSchema).default([]),
  })
  .strict();
export type TaskCreateBody = z.infer<typeof TaskCreateBodySchema>;

/** `PATCH /api/v1/tasks/{id}` — any subset; `completedAt` follows `status` on the server. */
export const TaskPatchBodySchema = z
  .object({
    title: TaskSchema.shape.title,
    notes: z.string(),
    status: TaskStatusSchema,
    priority: PrioritySchema,
    dueDate: DueDateSchema,
    allDay: z.boolean(),
    labelIds: z.array(z.string()),
    subtasks: z.array(SubtaskPatchSchema),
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
