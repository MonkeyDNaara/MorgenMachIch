import { z } from "zod";
import { MAX_IMPORT_BYTES, TRAINING_IMPORT_MAX } from "@/lib/constants/limits";
import { APP_LOCALE } from "@/lib/constants/locale";
import { TRAINING_BACKUP_APP_NAME } from "@/lib/domain/trainingBackup";
import { formatMegabytes } from "@/features/settings/lib/accountWriteError";
import { isTooLargeToImport } from "@/features/settings/lib/importSize";

const KINDS = [
  { kind: "workouts", one: "session", many: "sessions" },
  { kind: "trainings", one: "training", many: "trainings" },
  { kind: "exercises", one: "exercise", many: "exercises" },
] as const;

const rows = z.array(z.unknown());
const skipped = z.number().int().min(0);

/** The envelope only: the server has checked the rows. */
const TrainingFileSchema = z.object({
  app: z.literal(TRAINING_BACKUP_APP_NAME),
  version: z.number().int().min(1),
  skipped: z.object({ workouts: skipped, trainings: skipped, exercises: skipped }),
  data: z.object({ workouts: rows, trainings: rows, exercises: rows }),
});

export type TrainingFileNotes = {
  /** What the server had to leave out, e.g. ["1 session"]. */
  missing: string[];
  /** Why the file is too large to be imported. */
  excess: string[];
};

/** What to tell about an exported training file (#636). Throws if `text` isn't one. */
export function trainingFileNotes(text: string): TrainingFileNotes {
  const file = TrainingFileSchema.parse(JSON.parse(text));
  const number = (n: number) => n.toLocaleString(APP_LOCALE);

  const missing = KINDS.filter(({ kind }) => file.skipped[kind] > 0).map(
    ({ kind, one, many }) =>
      `${number(file.skipped[kind])} ${file.skipped[kind] === 1 ? one : many}`,
  );
  const excess = KINDS.filter(({ kind }) => file.data[kind].length > TRAINING_IMPORT_MAX[kind]).map(
    ({ kind, many }) =>
      `${number(file.data[kind].length)} ${many} (at most ${number(TRAINING_IMPORT_MAX[kind])})`,
  );
  if (isTooLargeToImport(text)) {
    excess.push(`more than ${formatMegabytes(MAX_IMPORT_BYTES)}`);
  }
  return { missing, excess };
}

/** Whether `text` calls itself a training file, to send it to the right block (#670). */
export function isTrainingFile(text: string): boolean {
  try {
    return TrainingFileSchema.pick({ app: true }).safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}
