import type { BackupExercise, BackupTraining, BackupWorkout } from "@/lib/types/training";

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

export type TrainingBackupFile = {
  app: typeof TRAINING_BACKUP_APP_NAME;
  version: number;
  exportedAt: string;
  data: TrainingBackupData;
};

/** The file's text. Not indented: with years of sets that would double its size. */
export function serializeTrainingBackup(data: TrainingBackupData, now: Date): string {
  const file: TrainingBackupFile = {
    app: TRAINING_BACKUP_APP_NAME,
    version: TRAINING_BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data,
  };
  return JSON.stringify(file);
}
