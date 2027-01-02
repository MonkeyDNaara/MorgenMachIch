"use client";

import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import TrainingImport from "@/features/settings/components/TrainingImport";
import { downloadTrainingBackup } from "@/lib/api/data";
import { backupFileName } from "@/lib/domain/backup";
import { useDataCounts } from "@/hooks/useServerData";
import { describeAccountWriteError } from "@/features/settings/lib/accountWriteError";
import { describeTrainingCounts, hasTrainingData } from "@/features/settings/lib/describeCounts";
import { subscribeDataReplaced } from "@/features/settings/lib/dataReplaced";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { trainingFileNotes, type TrainingFileNotes } from "@/features/settings/lib/trainingFile";

/**
 * The "Training" block of "Backup and restore" on /settings (#636, #637, #670), for the owner
 * only: the trainings, exercises and sessions as a file of their own, because the task backup
 * doesn't contain them.
 */
export default function TrainingBackupBlock() {
  const { data: counts, isError } = useDataCounts();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What to know about the last file. */
  const [notes, setNotes] = useState<TrainingFileNotes | null>(null);

  /** Imports and deletes so far: an export that one of them overtakes has nothing left to say. */
  const replaced = useRef(0);

  useEffect(
    () =>
      subscribeDataReplaced("training", () => {
        replaced.current += 1;
        setNotes(null);
      }),
    [],
  );

  async function handleExport() {
    if (exporting) return;
    const replacedBefore = replaced.current;
    setExporting(true);
    setError(null);
    setNotes(null);
    try {
      const { text, fileName } = await downloadTrainingBackup();
      // First, so a broken answer isn't saved as a copy.
      const fileNotes = trainingFileNotes(text);
      downloadTextFile(fileName ?? backupFileName(new Date(), "training"), text);
      if (replaced.current === replacedBefore) setNotes(fileNotes);
    } catch (err) {
      setError(
        describeAccountWriteError(err, "Couldn't export your training data — try again.").message,
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div
      role="group"
      aria-labelledby="backup-training"
      className="flex flex-col gap-4 border-t border-line pt-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id="backup-training" className="text-heading font-semibold">
          Training
        </h3>
        <p className="text-xs text-subtle">
          Save your trainings, exercises and sessions as a file, or restore them from one. The task
          backup doesn&apos;t contain them.
        </p>
      </div>

      <p className="font-mono text-xs text-muted">
        {counts === undefined
          ? isError
            ? "Couldn't load the counts."
            : "Loading…"
          : describeTrainingCounts(counts).join(" · ")}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting || counts === undefined || !hasTrainingData(counts)}
          aria-label={exporting ? "Exporting… training" : undefined}
          className="btn btn-primary btn-sm gap-1"
        >
          <Download size={14} />
          {exporting ? "Exporting…" : "Export training"}
        </button>
        {counts !== undefined && !hasTrainingData(counts) && (
          <span className="text-xs text-subtle">Nothing to export.</span>
        )}
      </div>

      {notes !== null && notes.missing.length > 0 && (
        <p role="alert" className="text-xs text-warning">
          The file was downloaded, but it isn&apos;t complete: {notes.missing.join(", ")}{" "}
          couldn&apos;t be exported, because the stored data is invalid.
        </p>
      )}
      {notes !== null && notes.excess.length > 0 && (
        <p role="alert" className="text-xs text-warning">
          The file was downloaded, but it&apos;s too large to be imported: {notes.excess.join(", ")}
          .
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}

      <TrainingImport />
    </div>
  );
}
