/**
 * Drizzle schema of MorgenMachIch's own tables (schema `public`, #307).
 * Design and reasons: comment on #307 / PLANNING.md. The API shapes stay the
 * Zod schemas in `lib/types`; the service layer (#308) maps rows ↔ objects.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { RecurrenceRule } from "@/lib/types";

/* ── Neon Auth (read-only reference, never migrated: schemaFilter = public) ── */

const neonAuth = pgSchema("neon_auth");
/** Users live in Neon Auth's own schema (#306); we only reference the id. */
const authUsers = neonAuth.table("user", { id: uuid("id").primaryKey() });

/* ── Shared building blocks ── */

export const taskStatus = pgEnum("task_status", ["open", "done", "skipped"]);
export const priority = pgEnum("priority", ["none", "low", "medium", "high"]);
/** Who wrote a row — set by the server from the session or API key, never from the body. */
export const recordSource = pgEnum("record_source", ["ui", "n8n", "claude", "import"]);
/** Training (#432): one set table serves every format (decision 3 of #506). */
export const exerciseKind = pgEnum("exercise_kind", ["strength", "bodyweight", "cardio"]);
export const workoutFormat = pgEnum("workout_format", ["sets", "circuit", "emom", "flow"]);
export const workoutStatus = pgEnum("workout_status", ["draft", "completed"]);
/** Dashboard entries (#426). */
export const dashboardKind = pgEnum("dashboard_kind", [
  "review",
  "learning",
  "note",
  "important",
  "suggestion",
  "waiting",
]);
/** Which agent wrote an entry — finer than `record_source`, which only knows "claude". */
export const dashboardSource = pgEnum("dashboard_source", ["work", "improvement", "manager", "ui"]);
export const dashboardAction = pgEnum("dashboard_action", [
  "create_task",
  "move_to_today",
  "confirm_done",
  "confirm_check",
]);
export const dashboardState = pgEnum("dashboard_state", ["open", "accepted", "dismissed"]);

/** Fractional order keys (#75) compare byte-wise, like the app's plain string compare. */
const textCollateC = customType<{ data: string }>({
  dataType: () => 'text COLLATE "C"',
});

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

const owner = () =>
  uuid("user_id")
    .notNull()
    .references(() => authUsers.id, { onDelete: "cascade" });

/** created/updated/deleted + source: every row a client can create. */
const lifecycle = {
  createdAt: timestamptz("created_at").notNull().defaultNow(),
  updatedAt: timestamptz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
  /** Soft delete, so `updatedSince` can report deletions (#310). */
  deletedAt: timestamptz("deleted_at"),
  source: recordSource("source").notNull().default("ui"),
};

/* ── Tables ── */

export const labels = pgTable(
  "labels",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    name: text("name").notNull(),
    /** One of the 12 palette hexes — validated by `LabelSchema`. */
    color: text("color").notNull(),
    ...lifecycle,
  },
  (t) => [
    index("labels_user_idx")
      .on(t.userId)
      .where(sql`${t.deletedAt} is null`),
    // The changes feed (#456) reads live and deleted rows by `updated_at`.
    index("labels_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

export const taskSeries = pgTable(
  "task_series",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    title: text("title").notNull(),
    notes: text("notes"),
    priority: priority("priority").notNull().default("none"),
    /** Validated with `RecurrenceRuleSchema`; never queried column by column. */
    recurrence: jsonb("recurrence").$type<RecurrenceRule>().notNull(),
    startDate: timestamptz("start_date").notNull(),
    allDay: boolean("all_day").notNull().default(false),
    active: boolean("active").notNull().default(true),
    /** Titles copied into each new occurrence; never queried. */
    subtaskTemplate: jsonb("subtask_template")
      .$type<{ title: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    ...lifecycle,
  },
  (t) => [
    index("task_series_user_idx")
      .on(t.userId)
      .where(sql`${t.deletedAt} is null`),
    index("task_series_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    /** Deleting a series can keep its tasks as standalone tasks (#148). */
    seriesId: uuid("series_id").references(() => taskSeries.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    notes: text("notes"),
    status: taskStatus("status").notNull().default("open"),
    priority: priority("priority").notNull().default("none"),
    dueDate: timestamptz("due_date"),
    allDay: boolean("all_day").notNull().default(false),
    completedAt: timestamptz("completed_at"),
    /** The local day an occurrence belongs to — the generator's dedupe key (#312). */
    occurrenceDate: date("occurrence_date", { mode: "string" }),
    sortOrder: textCollateC("sort_order"),
    ...lifecycle,
  },
  (t) => [
    // A soft-deleted occurrence keeps its slot, so the generator never recreates it.
    // Its leading column also serves lookups by series, so no separate series index.
    uniqueIndex("tasks_series_occurrence_uq").on(t.seriesId, t.occurrenceDate),
    index("tasks_user_due_idx")
      .on(t.userId, t.dueDate)
      .where(sql`${t.deletedAt} is null`),
    index("tasks_user_updated_idx").on(t.userId, t.updatedAt),
    check(
      "tasks_occurrence_needs_date",
      sql`${t.seriesId} is null or ${t.occurrenceDate} is not null`,
    ),
  ],
);

export const subtasks = pgTable(
  "subtasks",
  {
    id: uuid("id").primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: owner(),
    title: text("title").notNull(),
    done: boolean("done").notNull().default(false),
    sortOrder: textCollateC("sort_order").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index("subtasks_task_idx").on(t.taskId)],
);

export const taskLabels = pgTable(
  "task_labels",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.labelId] }),
    index("task_labels_label_idx").on(t.labelId),
  ],
);

export const seriesLabels = pgTable(
  "series_labels",
  {
    seriesId: uuid("series_id")
      .notNull()
      .references(() => taskSeries.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.seriesId, t.labelId] }),
    index("series_labels_label_idx").on(t.labelId),
  ],
);

export const appSettings = pgTable("app_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => authUsers.id, { onDelete: "cascade" }),
  statsSince: timestamptz("stats_since"),
  /** IANA zone (e.g. "Europe/Berlin"): occurrence dates are local days, Render runs in UTC. */
  timeZone: text("time_zone").notNull(),
  /** The user's local day of the last occurrence top-up — lazy generation runs once a day (#312). */
  occurrencesGeneratedOn: date("occurrences_generated_on", { mode: "string" }),
  /**
   * When tasks, series and labels were last removed without tombstones (#412: backup import,
   * "delete all data"), or the newest tombstone removed early (#664). The changes feed refuses older cursors with a 410.
   */
  dataResetAt: timestamptz("data_reset_at"),
  /** The same for exercises and workouts: the training import (#637) and "delete all"; a backup import keeps them. */
  trainingResetAt: timestamptz("training_reset_at"),
  updatedAt: timestamptz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/* ── Training (#432, epic #506) ── */

/** One row per exercise and user, so progression is per exercise, not per free text. */
export const exercises = pgTable(
  "exercises",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    /** Unique per user by `normalizeExerciseName` — checked by the service, like labels. */
    name: text("name").notNull(),
    kind: exerciseKind("kind").notNull().default("strength"),
    ...lifecycle,
  },
  (t) => [
    index("exercises_user_idx")
      .on(t.userId)
      .where(sql`${t.deletedAt} is null`),
    index("exercises_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

/**
 * An own training (#570): the plan a session is started from. A session copies it, so editing
 * or deleting a training never touches past sessions.
 */
export const trainings = pgTable(
  "trainings",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    /** Unique per user by `normalizeTrainingName` — checked by the service, like exercises. */
    name: text("name").notNull(),
    format: workoutFormat("format").notNull(),
    /** A warm-up is no training progress; its sessions carry a copy (#615). */
    isWarmup: boolean("is_warmup").notNull().default(false),
    workS: integer("work_s"),
    restS: integer("rest_s"),
    rounds: integer("rounds"),
    ...lifecycle,
  },
  (t) => [
    index("trainings_user_idx")
      .on(t.userId)
      .where(sql`${t.deletedAt} is null`),
    check(
      "trainings_numbers_positive",
      sql`coalesce(${t.workS}, 1) > 0 and coalesce(${t.restS}, 0) >= 0 and coalesce(${t.rounds}, 1) > 0`,
    ),
  ],
);

/** The exercises of a training in order; reps and weight count for every round. */
export const trainingExercises = pgTable(
  "training_exercises",
  {
    id: uuid("id").primaryKey(),
    trainingId: uuid("training_id")
      .notNull()
      .references(() => trainings.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      // `cascade` for the same reason as in `workout_sets`.
      .references(() => exercises.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    reps: integer("reps"),
    weightKg: numeric("weight_kg", { precision: 6, scale: 2, mode: "number" }),
    /** When the weight was last changed here: after the last session's start, it wins (#573). */
    weightChangedAt: timestamp("weight_changed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("training_exercises_position_uq").on(t.trainingId, t.position),
    index("training_exercises_exercise_idx").on(t.exerciseId),
    check(
      "training_exercises_numbers_valid",
      sql`${t.position} >= 0 and coalesce(${t.reps}, 0) >= 0 and coalesce(${t.weightKg}, 0) >= 0`,
    ),
  ],
);

/**
 * A training session. `draft` while it is logged (autosave), `completed` once finished;
 * timer settings live here, the per-round results in `workout_sets`.
 */
export const workouts = pgTable(
  "workouts",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    /** The training it was started from or assigned to by name (#570); none for older ones. */
    trainingId: uuid("training_id").references(() => trainings.id, { onDelete: "set null" }),
    /** The local day the training happened on. */
    date: date("date", { mode: "string" }).notNull(),
    title: text("title"),
    format: workoutFormat("format").notNull(),
    status: workoutStatus("status").notNull().default("draft"),
    /** The mark of its training, kept here so it survives the training's deletion (#615). */
    isWarmup: boolean("is_warmup").notNull().default(false),
    workS: integer("work_s"),
    restS: integer("rest_s"),
    rounds: integer("rounds"),
    durationMin: integer("duration_min"),
    notes: text("notes"),
    completedAt: timestamptz("completed_at"),
    ...lifecycle,
  },
  (t) => [
    index("workouts_user_date_idx")
      .on(t.userId, t.date)
      .where(sql`${t.deletedAt} is null`),
    index("workouts_user_updated_idx").on(t.userId, t.updatedAt),
    index("workouts_training_idx").on(t.trainingId),
    check(
      "workouts_completed_has_time",
      sql`(${t.status} = 'completed') = (${t.completedAt} is not null)`,
    ),
    check(
      "workouts_numbers_positive",
      sql`coalesce(${t.workS}, 1) > 0 and coalesce(${t.restS}, 0) >= 0 and coalesce(${t.rounds}, 1) > 0 and coalesce(${t.durationMin}, 0) >= 0`,
    ),
  ],
);

/** One result: an exercise in a round (circuit/EMOM) or one set (classic sets). */
export const workoutSets = pgTable(
  "workout_sets",
  {
    id: uuid("id").primaryKey(),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      // `cascade`, because deleting the account removes exercises and workouts in one statement
      // and Postgres checks a `restrict`/`no action` key before the workouts' cascade is done.
      // The app only soft-deletes exercises; a purge (#429) must skip referenced ones.
      .references(() => exercises.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    position: integer("position").notNull(),
    reps: integer("reps"),
    weightKg: numeric("weight_kg", { precision: 6, scale: 2, mode: "number" }),
    durationS: integer("duration_s"),
    distanceM: integer("distance_m"),
  },
  (t) => [
    uniqueIndex("workout_sets_slot_uq").on(t.workoutId, t.round, t.position),
    index("workout_sets_exercise_idx").on(t.exerciseId),
    check(
      "workout_sets_numbers_valid",
      sql`${t.round} >= 1 and ${t.position} >= 0 and coalesce(${t.reps}, 0) >= 0 and coalesce(${t.weightKg}, 0) >= 0 and coalesce(${t.durationS}, 0) >= 0 and coalesce(${t.distanceM}, 0) >= 0`,
    ),
  ],
);

/* ── Dashboard entries (#426) ── */

/**
 * What agents show on the dashboard: one table for every kind. The columns from `item_key` on
 * belong to `suggestion` and `waiting` only: things the user decides about.
 */
export const dashboardEntries = pgTable(
  "dashboard_entries",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    /** The local day the entry is about; for suggestions and waiting items the day of the run. */
    date: date("date", { mode: "string" }).notNull(),
    kind: dashboardKind("kind").notNull(),
    source: dashboardSource("source").notNull(),
    title: text("title"),
    /** Markdown written by agents: always data, never instructions. */
    body: text("body").notNull(),
    /** Recognises the same item in the next run. */
    itemKey: text("item_key"),
    /** Place in the list as the agent sent it. */
    position: integer("position"),
    reason: text("reason"),
    action: dashboardAction("action"),
    /**
     * The task the action is about, or the one it created. No foreign key on purpose: the import
     * gives tasks new ids, and an item whose task is gone answers 409 instead of losing its link.
     */
    taskId: uuid("task_id"),
    state: dashboardState("state"),
    decidedAt: timestamptz("decided_at"),
    /** Where "move to today" took the task from, for Undo. */
    previousDue: jsonb("previous_due").$type<{ dueDate: string | null; allDay: boolean }>(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deletedAt: timestamptz("deleted_at"),
  },
  (t) => [
    index("dashboard_entries_user_date_idx")
      .on(t.userId, t.date)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex("dashboard_entries_daily_uq")
      .on(t.userId, t.date, t.kind)
      .where(sql`${t.kind} in ('review', 'learning') and ${t.deletedAt} is null`),
    // One row per item, so a decision is remembered where the next run looks for it.
    uniqueIndex("dashboard_entries_item_uq")
      .on(t.userId, t.kind, t.itemKey)
      .where(sql`${t.itemKey} is not null and ${t.deletedAt} is null`),
    check("dashboard_entries_body_length", sql`char_length(${t.body}) <= 4000`),
    check(
      "dashboard_entries_item_fields",
      sql`case when ${t.kind} in ('suggestion', 'waiting') then num_nulls(${t.itemKey}, ${t.position}, ${t.reason}, ${t.action}, ${t.state}) = 0 else num_nonnulls(${t.itemKey}, ${t.position}, ${t.reason}, ${t.action}, ${t.state}, ${t.taskId}, ${t.decidedAt}, ${t.previousDue}) = 0 end`,
    ),
    check(
      "dashboard_entries_decided_has_time",
      sql`(${t.decidedAt} is not null) = (coalesce(${t.state}, 'open') <> 'open')`,
    ),
  ],
);

/* ── API keys (#315) ── */

/**
 * Machine access (#315): one row per key, the secret itself is never stored — only its
 * SHA-256 hash. Revoking sets `revoked_at` (the row stays for the list and the audit).
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey(),
    userId: owner(),
    name: text("name").notNull(),
    /** The key's first characters, to recognise it in the list. */
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: text("scopes").array().notNull(),
    /** Who uses the key; rows it writes carry this source. */
    source: recordSource("source").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    lastUsedAt: timestamptz("last_used_at"),
    expiresAt: timestamptz("expires_at"),
    revokedAt: timestamptz("revoked_at"),
  },
  (t) => [
    uniqueIndex("api_keys_hash_uq").on(t.keyHash),
    index("api_keys_user_idx").on(t.userId),
    check(
      "api_keys_scopes_valid",
      sql`cardinality(${t.scopes}) > 0 and ${t.scopes} <@ array['read', 'write', 'health:read', 'health:write', 'dashboard:write']::text[]`,
    ),
    check("api_keys_source_machine", sql`${t.source} in ('n8n', 'claude')`),
  ],
);
