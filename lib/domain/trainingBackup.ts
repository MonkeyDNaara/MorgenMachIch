import { TRAINING_IMPORT_MAX } from "@/lib/constants/limits";
import { BACKUP_APP_NAME, capErrors, isRecord, validateRows } from "@/lib/domain/backup";
import { normalizeExerciseName } from "@/lib/domain/exerciseNames";
import { normalizeTrainingName } from "@/lib/domain/trainingNames";
import {
  BackupExerciseSchema,
  BackupTrainingSchema,
  BackupWorkoutSchema,
  type BackupExercise,
  type BackupTraining,
  type BackupWorkout,
} from "@/lib/types/training";

/**
 * The file of the training export (#636). Its own name keeps it apart from the task backup:
 * each import refuses the other's file.
 */
export const TRAINING_BACKUP_APP_NAME = "morgenmachich-training";

/** Bump when the shape changes in a way old files can't satisfy. */
export const TRAINING_BACKUP_VERSION = 1;

export type TrainingBackupData = {
  exercises: BackupExercise[];
  trainings: BackupTraining[];
  workouts: BackupWorkout[];
};

export type TrainingBackup = {
  data: TrainingBackupData;
  /** Rows left out because what is stored breaks today's rules, so a copy with gaps says so. */
  skipped: Record<keyof TrainingBackupData, number>;
};

export type TrainingBackupFile = TrainingBackup & {
  app: typeof TRAINING_BACKUP_APP_NAME;
  version: number;
  exportedAt: string;
};

/** The file's text. Not indented: with years of sets that would double its size. */
export function serializeTrainingBackup({ data, skipped }: TrainingBackup, now: Date): string {
  const file: TrainingBackupFile = {
    app: TRAINING_BACKUP_APP_NAME,
    version: TRAINING_BACKUP_VERSION,
    exportedAt: now.toISOString(),
    skipped,
    data,
  };
  return JSON.stringify(file);
}

export type TrainingBackupParseResult =
  | { ok: true; file: { exportedAt: string; data: TrainingBackupData } }
  | { ok: false; errors: string[] };

/** The names that appear more than once, compared by `keyOf`, each as first written. */
function namesUsedTwice(rows: { name: string }[], keyOf: (name: string) => string): string[] {
  const first = new Map<string, string>();
  const twice = new Set<string>();
  for (const { name } of rows) {
    const key = keyOf(name);
    if (first.has(key)) twice.add(key);
    else first.set(key, name);
  }
  return [...twice].map((key) => first.get(key) as string);
}

/**
 * Parses and validates the text of a training file (#637), all or nothing like `parseBackup`:
 * envelope, limits, every row, then the rules between rows that the services keep too (references,
 * unique names, one open session per training).
 */
export function parseTrainingBackup(text: string): TrainingBackupParseResult {
  const refuse = (...errors: string[]) => ({ ok: false as const, errors: capErrors(errors) });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return refuse("This file isn't valid JSON.");
  }
  if (isRecord(raw) && raw.app === BACKUP_APP_NAME) {
    return refuse(
      'This is a backup of your tasks. Restore it under "Tasks" in "Backup and restore".',
    );
  }
  if (!isRecord(raw) || raw.app !== TRAINING_BACKUP_APP_NAME) {
    return refuse("This doesn't look like a MorgenMachIch training file.");
  }
  const { version, exportedAt, data } = raw;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return refuse("The file has a missing or invalid format version.");
  }
  if (version > TRAINING_BACKUP_VERSION) {
    return refuse(
      `This file was made by a newer version of MorgenMachIch (format v${version}); this version understands up to v${TRAINING_BACKUP_VERSION}.`,
    );
  }
  if (typeof exportedAt !== "string" || Number.isNaN(Date.parse(exportedAt))) {
    return refuse("The file is missing its export date.");
  }
  if (
    !isRecord(data) ||
    !Array.isArray(data.exercises) ||
    !Array.isArray(data.trainings) ||
    !Array.isArray(data.workouts)
  ) {
    return refuse("The file is missing its exercises, trainings or sessions.");
  }

  const tooMany = (
    [
      ["sessions", data.workouts.length, TRAINING_IMPORT_MAX.workouts],
      ["trainings", data.trainings.length, TRAINING_IMPORT_MAX.trainings],
      ["exercises", data.exercises.length, TRAINING_IMPORT_MAX.exercises],
    ] as const
  ).filter(([, length, max]) => length > max);
  if (tooMany.length > 0) {
    return refuse(
      ...tooMany.map(
        ([word, length, max]) => `The file has ${length} ${word}; at most ${max} can be imported.`,
      ),
    );
  }

  const errors: string[] = [];
  const exercises = validateRows<BackupExercise>(
    "Exercise",
    data.exercises,
    BackupExerciseSchema,
    errors,
  );
  const trainings = validateRows<BackupTraining>(
    "Training",
    data.trainings,
    BackupTrainingSchema,
    errors,
  );
  const workouts = validateRows<BackupWorkout>(
    "Session",
    data.workouts,
    BackupWorkoutSchema,
    errors,
  );
  // The rules between rows only make sense once every row is valid.
  if (errors.length > 0) return refuse(...errors);

  // A deleted exercise may have the name of a live one.
  const live = exercises.filter((exercise) => exercise.deletedAt === null);
  for (const name of namesUsedTwice(live, normalizeExerciseName)) {
    errors.push(`More than one exercise is named "${name}".`);
  }
  for (const name of namesUsedTwice(trainings, normalizeTrainingName)) {
    errors.push(`More than one training is named "${name}".`);
  }

  const exerciseIds = new Set(exercises.map((exercise) => exercise.id));
  const unknown = (items: { exerciseId: string }[]) =>
    items.some((item) => !exerciseIds.has(item.exerciseId));
  for (const training of trainings) {
    if (unknown(training.exercises)) {
      errors.push(`Training "${training.name}" has an exercise that isn't in the file.`);
    }
  }
  const trainingNames = new Map(trainings.map((training) => [training.id, training.name]));
  const open = new Map<string, number>();
  for (const { date, status, trainingId, sets } of workouts) {
    if (unknown(sets)) {
      errors.push(`The session of ${date} has an exercise that isn't in the file.`);
    }
    if (trainingId === null) continue;
    if (!trainingNames.has(trainingId)) {
      errors.push(`The session of ${date} belongs to a training that isn't in the file.`);
    } else if (status === "draft") {
      open.set(trainingId, (open.get(trainingId) ?? 0) + 1);
    }
  }
  for (const [id, sessions] of open) {
    if (sessions > 1) {
      errors.push(`Training "${trainingNames.get(id)}" has more than one open session.`);
    }
  }
  if (errors.length > 0) return refuse(...errors);
  return { ok: true, file: { exportedAt, data: { exercises, trainings, workouts } } };
}
