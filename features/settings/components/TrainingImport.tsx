"use client";

import { useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import {
  ImportError,
  ImportFilePicker,
  RejectedFile,
} from "@/features/settings/components/ImportParts";
import {
  describeAccountWriteError,
  formatMegabytes,
  type AccountWriteError,
} from "@/features/settings/lib/accountWriteError";
import { describeTrainingCounts, hasTrainingData } from "@/features/settings/lib/describeCounts";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { trainingFileNotes, type TrainingFileNotes } from "@/features/settings/lib/trainingFile";
import { useDataCounts } from "@/hooks/useServerData";
import { offlineError } from "@/lib/api/client";
import {
  downloadTrainingBackup,
  getDataCounts,
  importTrainingBackup,
  type TrainingCounts,
} from "@/lib/api/data";
import { queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";
import { APP_LOCALE } from "@/lib/constants/locale";
import { backupFileName } from "@/lib/domain/backup";
import { parseTrainingBackup } from "@/lib/domain/trainingBackup";

type Stage =
  | { kind: "idle" }
  | { kind: "rejected"; fileName: string; errors: string[] }
  | {
      kind: "preview";
      fileName: string;
      exportedAt: string;
      counts: TrainingCounts;
      /** Rows the export already had to leave out. */
      missing: string[];
      /** The file's JSON as written: the server checks it itself. */
      raw: unknown;
    }
  | { kind: "done"; restored: TrainingCounts; savedCopy: boolean };

const describe = (counts: Partial<TrainingCounts>) => describeTrainingCounts(counts).join(" · ");

function readPreview(fileName: string, text: string): Stage {
  const result = parseTrainingBackup(text);
  if (!result.ok) return { kind: "rejected", fileName, errors: result.errors };
  const { exportedAt, data } = result.file;
  return {
    kind: "preview",
    fileName,
    exportedAt,
    counts: {
      trainings: data.trainings.length,
      workouts: data.workouts.length,
      // Like the counts of the account, without deleted ones.
      exercises: data.exercises.filter((exercise) => exercise.deletedAt === null).length,
    },
    missing: trainingFileNotes(text).missing,
    raw: JSON.parse(text),
  };
}

/**
 * Restores a training file (#637), the same steps as "Restore from backup": the file is checked as
 * a whole, a preview compares it with the account, and on confirm the current training data is
 * downloaded before the server replaces it.
 */
export default function TrainingImport() {
  const queryClient = useQueryClient();
  const { data: currentCounts, isError: countsFailed, isPaused } = useDataCounts();

  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [inputKey, setInputKey] = useState(0);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<AccountWriteError | null>(null);
  /** Why the safety copy can't bring everything back; the import then needs a second confirm. */
  const [copyProblems, setCopyProblems] = useState<TrainingFileNotes | null>(null);

  function show(next: Stage) {
    setStage(next);
    setError(null);
    setCopyProblems(null);
    setInputKey((key) => key + 1);
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reject = (message: string) =>
      show({ kind: "rejected", fileName: file.name, errors: [message] });
    if (file.size > MAX_IMPORT_BYTES) {
      const limit = formatMegabytes(MAX_IMPORT_BYTES);
      reject(`The file is ${formatMegabytes(file.size)} — training files can be at most ${limit}.`);
      return;
    }
    try {
      show(readPreview(file.name, await file.text()));
    } catch {
      reject("Couldn't read that file.");
    }
  }

  /** Downloads what is in the account now. False when there is nothing worth saving. */
  async function saveCopy(): Promise<{ saved: boolean; problems: TrainingFileNotes | null }> {
    // Read fresh: the cached counts may be older than the last change. Unknown counts as data.
    const fresh = await queryClient
      .fetchQuery({ queryKey: queryKeys.dataCounts, queryFn: () => getDataCounts(), staleTime: 0 })
      .catch(() => undefined);
    if (fresh !== undefined && !hasTrainingData(fresh)) return { saved: false, problems: null };
    const { text } = await downloadTrainingBackup();
    // First, so a broken answer isn't taken for a copy.
    const notes = trainingFileNotes(text);
    downloadTextFile(backupFileName(new Date(), "training-before-import"), text);
    const incomplete = notes.missing.length > 0 || notes.excess.length > 0;
    return { saved: true, problems: incomplete ? notes : null };
  }

  async function handleConfirm() {
    if (stage.kind !== "preview" || importing) return;
    setImporting(true);
    setError(null);
    try {
      // Offline, the count would wait and the import would start by itself later.
      if (!onlineManager.isOnline()) throw offlineError();
      const copy = await saveCopy();
      if (copy.problems !== null && copyProblems === null) {
        setCopyProblems(copy.problems);
        return;
      }
      const restored = await importTrainingBackup(stage.raw);
      show({ kind: "done", restored, savedCopy: copy.saved });
      void queryClient.resetQueries();
    } catch (err) {
      // Everything on screen may be out of date now; an empty key matches every query.
      refetchAfterTimeout(queryClient, err, []);
      setError(
        describeAccountWriteError(
          err,
          "Import failed — your training data was not changed. Try again.",
        ),
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {stage.kind === "done" && (
        <>
          <p
            role="status"
            className="rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-base-content/70"
          >
            Import complete — {describe(stage.restored)} restored.
            {stage.savedCopy && " Your previous training data was downloaded first."}
          </p>
          <button
            type="button"
            onClick={() => show({ kind: "idle" })}
            className="btn btn-ghost btn-sm self-start"
          >
            Done
          </button>
        </>
      )}

      {(stage.kind === "idle" || stage.kind === "rejected") && (
        <ImportFilePicker
          label="Choose training file…"
          hint=".json from Export training"
          inputKey={inputKey}
          onChange={handleFileChange}
        />
      )}
      {stage.kind === "rejected" && (
        <RejectedFile fileName={stage.fileName} errors={stage.errors} />
      )}

      {stage.kind === "preview" && (
        <>
          <div className="flex flex-col gap-2 rounded-lg surface-sunken p-3 font-mono text-xs">
            <p className="text-subtle">{stage.fileName}</p>
            <p>
              <span className="text-subtle">In the file: </span>
              {describe(stage.counts)}
            </p>
            <p className="text-subtle">
              Exported{" "}
              {new Date(stage.exportedAt).toLocaleString(APP_LOCALE, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </p>
            <p>
              <span className="text-subtle">In your account now: </span>
              {currentCounts !== undefined
                ? describe(currentCounts)
                : countsFailed
                  ? "couldn't be loaded"
                  : isPaused
                    ? "not available offline"
                    : "…"}
            </p>
          </div>
          {stage.missing.length > 0 && (
            <p className="text-xs text-warning">
              The file isn&apos;t complete: {stage.missing.join(", ")} couldn&apos;t be exported.
            </p>
          )}
          <p className="text-xs text-muted">
            {currentCounts !== undefined && !hasTrainingData(currentCounts)
              ? "You have no training data yet, so nothing will be overwritten."
              : "Replacing deletes all trainings, sessions and exercises in your account. They are downloaded first as a safety copy. Tasks stay as they are."}
          </p>
          {copyProblems !== null && (
            <p role="alert" className="text-xs text-warning">
              Nothing was imported yet. The safety copy was downloaded, but it can&apos;t bring
              everything back:{" "}
              {[
                ...copyProblems.missing.map((rows) => `${rows} couldn't be exported`),
                ...copyProblems.excess.map((reason) => `too large to be imported, ${reason}`),
              ].join("; ")}
              .
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConfirm}
              disabled={importing}
              className="btn btn-error btn-sm"
            >
              {importing
                ? "Importing…"
                : copyProblems !== null
                  ? "Replace anyway"
                  : "Replace training data with this file"}
            </button>
            <button
              type="button"
              onClick={() => show({ kind: "idle" })}
              disabled={importing}
              className="btn btn-ghost btn-sm"
            >
              Cancel
            </button>
          </div>
        </>
      )}

      {error && <ImportError error={error} />}
    </div>
  );
}
