"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import TrainingImport from "@/features/settings/components/TrainingImport";
import { downloadTrainingBackup } from "@/lib/api/data";
import { backupFileName } from "@/lib/domain/backup";
import { useDataCounts } from "@/hooks/useServerData";
import { describeAccountWriteError } from "@/features/settings/lib/accountWriteError";
import { describeTrainingCounts, hasTrainingData } from "@/features/settings/lib/describeCounts";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { trainingFileNotes, type TrainingFileNotes } from "@/features/settings/lib/trainingFile";

/**
 * "Training data" on /settings (#636, #637), for the owner only: the trainings, exercises and
 * sessions as a file of their own, because the backup doesn't contain them.
 */
export default function TrainingDataSection() {
  const { data: counts, isError } = useDataCounts();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What to know about the last file. */
  const [notes, setNotes] = useState<TrainingFileNotes | null>(null);

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotes(null);
    try {
      const { text, fileName } = await downloadTrainingBackup();
      // First, so a broken answer isn't saved as a copy.
      const fileNotes = trainingFileNotes(text);
      downloadTextFile(fileName ?? backupFileName(new Date(), "training"), text);
      setNotes(fileNotes);
    } catch (err) {
      setError(
        describeAccountWriteError(err, "Couldn't export your training data — try again.").message,
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <section aria-labelledby="training-data" className="flex flex-col gap-4 surface-panel p-4">
      <div className="flex flex-col gap-1">
        <h2 id="training-data" className="font-mono text-eyebrow text-muted uppercase">
          Training data
        </h2>
        <p className="text-xs text-subtle">
          Save your trainings, exercises and sessions as a file, or restore them from one. The
          backup above doesn&apos;t contain them.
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
    </section>
  );
}
