import { MAX_IMPORT_BYTES, TRAINING_IMPORT_MAX } from "@/lib/constants/limits";
import { APP_LOCALE } from "@/lib/constants/locale";
import type { TrainingBackupFile } from "@/lib/domain/trainingBackup";
import { formatMegabytes } from "@/features/settings/lib/accountWriteError";

const KINDS = [
  ["sessions", "workouts"],
  ["trainings", "trainings"],
  ["exercises", "exercises"],
] as const;

/** Why an exported training file (#636) is too large to be imported; empty if it isn't. */
export function trainingFileExcess(text: string): string[] {
  const { data } = JSON.parse(text) as TrainingBackupFile;
  const number = (n: number) => n.toLocaleString(APP_LOCALE);
  const reasons = KINDS.filter(([, kind]) => data[kind].length > TRAINING_IMPORT_MAX[kind]).map(
    ([word, kind]) =>
      `${number(data[kind].length)} ${word} (at most ${number(TRAINING_IMPORT_MAX[kind])})`,
  );
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) {
    reasons.push(`more than ${formatMegabytes(MAX_IMPORT_BYTES)}`);
  }
  return reasons;
}
