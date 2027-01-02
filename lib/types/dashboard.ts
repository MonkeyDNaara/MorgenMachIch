import { z } from "zod";
import { hasControlCharacter, NO_CONTROL_CHARACTERS } from "@/lib/domain/controlCharacters";
import { IsoDateTimeSchema, TaskSchema } from "@/lib/types";
import { LocalDateSchema } from "@/lib/types/training";

/**
 * Dashboard entries (#426): what agents show on the dashboard. Shared by the service, the
 * routes and the backup. The text is Markdown written by agents and always treated as data.
 */

/** Kinds with at most one entry per user and day. */
export const DAILY_KINDS = ["review", "learning"] as const;
export type DailyKind = (typeof DAILY_KINDS)[number];

/** Kinds with any number of entries per day. */
export const NOTE_KINDS = ["important", "note"] as const;

/** Kinds the user decides about; each run of the Manager replaces the open list. */
export const ITEM_KINDS = ["suggestion", "waiting"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const DashboardSourceSchema = z.enum(["work", "improvement", "manager", "ui"]);
export type DashboardSource = z.infer<typeof DashboardSourceSchema>;

export const ENTRY_TITLE_MAX = 200;
export const ENTRY_BODY_MAX = 4000;
export const ITEM_KEY_MAX = 200;
export const ITEM_REASON_MAX = 500;
/** Most items one list may hold; the suggestions are limited on purpose (decision 2.4). */
export const LIST_MAX: Record<ItemKind, number> = { suggestion: 5, waiting: 50 };
/** Most important items and notes, together, a user may create in 24 hours (#640). */
export const NOTES_PER_DAY_MAX = 50;
/** A dismissed item stays away this long. */
export const DISMISSED_DAYS = 30;
/** Longest range `GET /api/v1/dashboard` answers. */
export const RANGE_DAYS_MAX = 366;

const TitleSchema = z.string().trim().min(1).max(ENTRY_TITLE_MAX);
const TextSchema = z.string().max(ENTRY_BODY_MAX);
const FilledTextSchema = TextSchema.refine((text) => text.trim() !== "", "Enter a text");

/** An entry as the API returns it; the fields from `itemKey` to `decidedAt` are null for notes. */
export const DashboardEntrySchema = z.object({
  id: z.uuid(),
  date: LocalDateSchema,
  kind: z.enum([...DAILY_KINDS, ...NOTE_KINDS, ...ITEM_KINDS]),
  source: DashboardSourceSchema,
  title: z.string().nullable(),
  body: z.string(),
  itemKey: z.string().nullable(),
  reason: z.string().nullable(),
  action: z.enum(["create_task", "move_to_today", "confirm_done", "confirm_check"]).nullable(),
  taskId: z.uuid().nullable(),
  state: z.enum(["open", "accepted", "dismissed"]).nullable(),
  decidedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type DashboardEntry = z.infer<typeof DashboardEntrySchema>;

/* ── Backup ── */

export const BACKUP_DASHBOARD_KINDS = [...DAILY_KINDS, ...NOTE_KINDS];

/** An entry in a backup file; suggestions and waiting items are never part of one. */
export const BackupDashboardEntrySchema = z.object({
  id: z.string(),
  date: LocalDateSchema,
  kind: z.enum(BACKUP_DASHBOARD_KINDS),
  source: DashboardSourceSchema,
  title: TitleSchema.nullable(),
  body: FilledTextSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type BackupDashboardEntry = z.infer<typeof BackupDashboardEntrySchema>;

/* ── Request bodies (strict, like `lib/types/api.ts`) ── */

/** `GET /api/v1/dashboard?from&to` — both days are included. */
export const DashboardRangeSchema = z
  .object({ from: LocalDateSchema, to: LocalDateSchema })
  .refine(({ from, to }) => from <= to, { path: ["to"], message: "Must not be before from" })
  .refine(({ from, to }) => Date.parse(to) - Date.parse(from) < RANGE_DAYS_MAX * 86_400_000, {
    path: ["to"],
    message: `At most ${RANGE_DAYS_MAX} days`,
  });
export type DashboardRange = z.infer<typeof DashboardRangeSchema>;

/** The `{date}` of a path. */
export const DashboardDateSchema = z.object({ date: LocalDateSchema });

/**
 * A text without control characters, like those of tasks; checked before a trim could drop one.
 * Only for bodies: a stored entry that holds one is still read and exported.
 */
const textBody = <T extends z.ZodType<unknown, string>>(schema: T) =>
  z
    .string()
    .refine((text) => !hasControlCharacter(text), NO_CONTROL_CHARACTERS)
    .pipe(schema);

const TitleBodySchema = textBody(TitleSchema);
const NotesBodySchema = textBody(TextSchema).default("");

/** `PUT /api/v1/dashboard/{date}/{review|learning}` */
export const DailyEntryBodySchema = z
  .object({
    title: TitleBodySchema.nullable().default(null),
    body: textBody(FilledTextSchema),
  })
  .strict();
export type DailyEntryBody = z.infer<typeof DailyEntryBodySchema>;

/** `POST /api/v1/dashboard/entries` */
export const NoteEntryBodySchema = DailyEntryBodySchema.extend({
  date: LocalDateSchema,
  kind: z.enum(NOTE_KINDS),
});
export type NoteEntryBody = z.infer<typeof NoteEntryBodySchema>;

const itemFields = {
  key: textBody(z.string().trim().min(1).max(ITEM_KEY_MAX)),
  title: TitleBodySchema.pipe(TaskSchema.shape.title),
  reason: textBody(z.string().trim().min(1).max(ITEM_REASON_MAX)),
};
const SuggestionSchema = z.discriminatedUnion("action", [
  // `body` becomes the notes of the new task.
  z.object({ ...itemFields, action: z.literal("create_task"), body: NotesBodySchema }).strict(),
  z.object({ ...itemFields, action: z.literal("move_to_today"), taskId: z.uuid() }).strict(),
]);
const WaitingItemSchema = z.discriminatedUnion("action", [
  z.object({ ...itemFields, action: z.literal("confirm_done"), taskId: z.uuid() }).strict(),
  z.object({ ...itemFields, action: z.literal("confirm_check"), body: NotesBodySchema }).strict(),
]);
export type DashboardItem = z.infer<typeof SuggestionSchema> | z.infer<typeof WaitingItemSchema>;

const uniqueKeys = (items: { key: string }[]) =>
  new Set(items.map((item) => item.key)).size === items.length;

/** `PUT /api/v1/dashboard/suggestions` — the full list, best first. */
export const SuggestionsBodySchema = z
  .object({
    items: z
      .array(SuggestionSchema)
      .max(LIST_MAX.suggestion)
      .refine(uniqueKeys, "Each key only once"),
  })
  .strict();

/** `PUT /api/v1/dashboard/waiting` — the full list in display order. */
export const WaitingBodySchema = z
  .object({
    items: z
      .array(WaitingItemSchema)
      .max(LIST_MAX.waiting)
      .refine(uniqueKeys, "Each key only once"),
  })
  .strict();

/** `POST /api/v1/dashboard/entries/{id}/decision` */
export const DecisionBodySchema = z
  .object({ decision: z.enum(["accept", "dismiss", "undo"]) })
  .strict();
export type Decision = z.infer<typeof DecisionBodySchema>["decision"];
