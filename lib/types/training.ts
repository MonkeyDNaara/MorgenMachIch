import { z } from "zod";

/**
 * Training (#432, epic #506): exercises, workouts and their sets. Zod schemas are the single
 * source of truth for the types and for validation in the services and routes.
 *
 * One set table serves every format (decision 3 of #506): a set is an exercise in a `round`
 * at a `position`; timed formats (circuit 40/20, EMOM) record the reps done in the interval,
 * classic sets record reps × weight. Limits marked "assumption" are not confirmed by Niko yet;
 * the value bounds below are (#532, Niko 2026-12-11).
 */

export const ExerciseKindSchema = z.enum(["strength", "bodyweight", "cardio"]);
export type ExerciseKind = z.infer<typeof ExerciseKindSchema>;

export const WorkoutFormatSchema = z.enum(["sets", "circuit", "emom", "flow"]);
export type WorkoutFormat = z.infer<typeof WorkoutFormatSchema>;

export const WorkoutStatusSchema = z.enum(["draft", "completed"]);
export type WorkoutStatus = z.infer<typeof WorkoutStatusSchema>;

/** Assumption: 80 characters is enough for an exercise name. */
export const EXERCISE_NAME_MAX = 80;
/** Assumption: notes on a workout up to 2000 characters. */
export const WORKOUT_NOTES_MAX = 2000;

export const ExerciseNameSchema = z.string().trim().min(1).max(EXERCISE_NAME_MAX);

export const ExerciseSchema = z.object({
  id: z.string(),
  name: ExerciseNameSchema,
  kind: ExerciseKindSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Exercise = z.infer<typeof ExerciseSchema>;

export const NewExerciseSchema = z.object({
  name: ExerciseNameSchema,
  kind: ExerciseKindSchema.default("strength"),
});
export type NewExercise = z.input<typeof NewExerciseSchema>;

const count = z.number().int().min(0);

/**
 * Upper bounds (#532, finding F4 of #515, confirmed by Niko 2026-12-11). Without them a value
 * above Postgres' `integer` range gave a 500 instead of a 422, and a huge `rounds` would keep
 * the timer running for days.
 */
export const WORK_S_MAX = 3600;
export const REST_S_MAX = 3600;
export const ROUNDS_MAX = 100;
export const DURATION_MIN_MAX = 600;
export const REPS_MAX = 1000;
export const SET_DURATION_S_MAX = 86_400;
export const DISTANCE_M_MAX = 100_000;
export const WORKOUT_SETS_MAX = 500;
/** Highest round and position of a set (#597, confirmed by Niko 2026-12-25). */
export const SET_ROUND_MAX = 500;
export const SET_POSITION_MAX = 500;

export const WorkoutSetSchema = z.object({
  exerciseId: z.string(),
  /** 1-based round (circuit/EMOM) or set number (classic sets). */
  round: z.number().int().min(1).max(SET_ROUND_MAX),
  /** Order of the exercise inside the round, 0-based. */
  position: count.max(SET_POSITION_MAX),
  reps: count.max(REPS_MAX).nullable(),
  /** Assumption: up to 999.99 kg, two decimals (numeric(6,2)). */
  weightKg: z
    .number()
    .min(0)
    .max(999.99)
    .refine((kg) => Math.abs(kg * 100 - Math.round(kg * 100)) < 1e-9, "At most two decimals")
    .nullable(),
  durationS: count.max(SET_DURATION_S_MAX).nullable(),
  distanceM: count.max(DISTANCE_M_MAX).nullable(),
});
export type WorkoutSet = z.infer<typeof WorkoutSetSchema>;

/** First and last day a workout can have (#597, confirmed by Niko 2026-12-25). */
export const WORKOUT_DATE_MIN = "2000-01-01";
export const WORKOUT_DATE_MAX = "2100-12-31";

/** A local day, `YYYY-MM-DD`; days in this form compare as text. */
export const LocalDateSchema = z.iso
  .date()
  .refine((day) => day >= WORKOUT_DATE_MIN && day <= WORKOUT_DATE_MAX, {
    message: `Must be between ${WORKOUT_DATE_MIN} and ${WORKOUT_DATE_MAX}`,
  });

/** Assumption: 80 characters for a workout title ("Circuit 40/20"). */
export const WORKOUT_TITLE_MAX = 80;

const uniqueSlots = (sets: WorkoutSet[]) =>
  new Set(sets.map((s) => `${s.round}:${s.position}`)).size === sets.length;
const SLOTS_MESSAGE = { path: ["sets"], message: "Two sets share the same round and position" };

/** The fields without the cross-field rules, so `NewWorkoutSchema` can omit from it (Zod 4). */
const WorkoutFieldsSchema = z.object({
  id: z.string(),
  date: LocalDateSchema,
  title: z.string().trim().min(1).max(WORKOUT_TITLE_MAX).nullable(),
  format: WorkoutFormatSchema,
  status: WorkoutStatusSchema,
  /** The mark of its training (#615); only changing the training changes it. */
  isWarmup: z.boolean(),
  workS: z.number().int().min(1).max(WORK_S_MAX).nullable(),
  restS: count.max(REST_S_MAX).nullable(),
  rounds: z.number().int().min(1).max(ROUNDS_MAX).nullable(),
  durationMin: count.max(DURATION_MIN_MAX).nullable(),
  notes: z.string().max(WORKOUT_NOTES_MAX).nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  sets: z.array(WorkoutSetSchema).max(WORKOUT_SETS_MAX),
});

const completionFits = (w: { status: WorkoutStatus; completedAt: string | null }) =>
  (w.status === "completed") === (w.completedAt !== null);
const COMPLETION_MESSAGE = {
  path: ["completedAt"],
  message: "A completed workout needs a completion time, a draft none",
};

export const WorkoutSchema = WorkoutFieldsSchema.refine(completionFits, COMPLETION_MESSAGE).refine(
  (w) => uniqueSlots(w.sets),
  SLOTS_MESSAGE,
);
export type Workout = z.infer<typeof WorkoutSchema>;

/** What a client sends to create a workout: always a draft, the server sets ids and times. */
export const NewWorkoutSchema = WorkoutFieldsSchema.omit({
  id: true,
  status: true,
  isWarmup: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
}).refine((w) => uniqueSlots(w.sets), SLOTS_MESSAGE);
export type NewWorkout = z.infer<typeof NewWorkoutSchema>;

/** A change to a workout; `sets`, when given, replaces all sets (autosave sends the whole list). */
export type WorkoutPatch = Partial<NewWorkout>;

/**
 * "Repeat last training" (#507, decision 5 of #506): an unsaved draft shape from an earlier
 * workout. Reps start empty; `lastReps` carries what was done last time as a reference.
 */
export const WorkoutTemplateSchema = z.object({
  title: WorkoutFieldsSchema.shape.title,
  format: WorkoutFormatSchema,
  workS: WorkoutFieldsSchema.shape.workS,
  restS: WorkoutFieldsSchema.shape.restS,
  rounds: WorkoutFieldsSchema.shape.rounds,
  sourceWorkoutId: z.string(),
  sets: z.array(WorkoutSetSchema.extend({ lastReps: count.nullable() })),
});
export type WorkoutTemplate = z.infer<typeof WorkoutTemplateSchema>;

/** Assumption: 50 exercises are enough for one training. */
export const TRAINING_EXERCISES_MAX = 50;

/** One exercise of a training: planned reps and weight, the same for every round. */
export const TrainingExerciseSchema = z.object({
  exerciseId: z.string(),
  reps: WorkoutSetSchema.shape.reps,
  weightKg: WorkoutSetSchema.shape.weightKg,
});
export type TrainingExercise = z.infer<typeof TrainingExerciseSchema>;

/** The fields without the cross-field rule, so `NewTrainingSchema` can omit from it (Zod 4). */
const TrainingFieldsSchema = z.object({
  id: z.string(),
  /** Unique per user by `normalizeTrainingName` — checked by the service. */
  name: z.string().trim().min(1).max(WORKOUT_TITLE_MAX),
  format: WorkoutFormatSchema,
  /** A warm-up doesn't count as training progress (#615). */
  isWarmup: z.boolean(),
  workS: WorkoutFieldsSchema.shape.workS,
  restS: WorkoutFieldsSchema.shape.restS,
  rounds: WorkoutFieldsSchema.shape.rounds,
  /** In training order. */
  exercises: z.array(TrainingExerciseSchema).max(TRAINING_EXERCISES_MAX),
  /** The session that was started and not finished yet ("Continue"), derived. */
  openWorkoutId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const fitsSets = (t: { rounds: number | null; exercises: unknown[] }) =>
  (t.rounds ?? 1) * t.exercises.length <= WORKOUT_SETS_MAX;
const FITS_SETS_MESSAGE = {
  path: ["exercises"],
  message: `Rounds times exercises must not exceed ${WORKOUT_SETS_MAX} sets`,
};

/**
 * The owner's own training (#570): what a session is started from. A session copies it, so
 * changing a training never changes a session, with one exception: the warm-up mark (#615).
 */
export const TrainingSchema = TrainingFieldsSchema.refine(fitsSets, FITS_SETS_MESSAGE);
export type Training = z.infer<typeof TrainingSchema>;

/** What a client sends to create a training; the server sets ids and times. */
export const NewTrainingSchema = TrainingFieldsSchema.omit({
  id: true,
  openWorkoutId: true,
  createdAt: true,
  updatedAt: true,
})
  .extend({ isWarmup: TrainingFieldsSchema.shape.isWarmup.default(false) })
  .refine(fitsSets, FITS_SETS_MESSAGE);
export type NewTraining = z.input<typeof NewTrainingSchema>;

/** A change to a training; `exercises`, when given, replaces the whole list. */
export type TrainingPatch = Partial<NewTraining>;

/* ── The file of the training export (#636) and import (#637) ── */

/** Ids stay the same on import, so they must fit a `uuid` column; equal ids compare as text. */
const BackupIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Invalid id")
  .toLowerCase();

const BACKUP_TIME_MIN = Date.parse(`${WORKOUT_DATE_MIN}T00:00:00Z`);
const BACKUP_TIME_MAX = Date.parse(`${WORKOUT_DATE_MAX}T23:59:59.999Z`);

/** A point in time Postgres can store, in the same years as a workout's day. */
const BackupTimeSchema = z.iso
  .datetime({ offset: true })
  .refine((time) => !(Date.parse(time) < BACKUP_TIME_MIN || Date.parse(time) > BACKUP_TIME_MAX), {
    message: `Must be between ${WORKOUT_DATE_MIN} and ${WORKOUT_DATE_MAX}`,
  });

const backupRow = {
  id: BackupIdSchema,
  createdAt: BackupTimeSchema,
  updatedAt: BackupTimeSchema,
};

/**
 * `deletedAt` is set for a deleted exercise that a session or training in the file still uses:
 * without it their sets would point at nothing.
 */
export const BackupExerciseSchema = ExerciseSchema.extend({
  ...backupRow,
  deletedAt: BackupTimeSchema.nullable(),
});
export type BackupExercise = z.infer<typeof BackupExerciseSchema>;

/** A training with the time of each weight change (#573), which decides the next start weight. */
export const BackupTrainingSchema = TrainingFieldsSchema.omit({ openWorkoutId: true })
  .extend({
    ...backupRow,
    exercises: z
      .array(
        TrainingExerciseSchema.extend({
          exerciseId: BackupIdSchema,
          weightChangedAt: BackupTimeSchema.nullable(),
        }),
      )
      .max(TRAINING_EXERCISES_MAX),
  })
  .refine(fitsSets, FITS_SETS_MESSAGE);
export type BackupTraining = z.infer<typeof BackupTrainingSchema>;

/** A session with its training, `null` if it has none. */
export const BackupWorkoutSchema = WorkoutFieldsSchema.extend({
  ...backupRow,
  trainingId: BackupIdSchema.nullable(),
  completedAt: BackupTimeSchema.nullable(),
  sets: z.array(WorkoutSetSchema.extend({ exerciseId: BackupIdSchema })).max(WORKOUT_SETS_MAX),
})
  .refine(completionFits, COMPLETION_MESSAGE)
  .refine((w) => uniqueSlots(w.sets), SLOTS_MESSAGE);
export type BackupWorkout = z.infer<typeof BackupWorkoutSchema>;

/** One point of an exercise's progression: the top set of one completed workout. */
export type ProgressionPoint = {
  workoutId: string;
  date: string;
  weightKg: number | null;
  reps: number | null;
};
