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
import { announceDataReplaced } from "@/features/settings/lib/dataReplaced";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { trainingFileNotes } from "@/features/settings/lib/trainingFile";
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
  | { kind: "done"; restored: TrainingCounts; savedCopy: "none" | "complete" | "incomplete" };

const describe = (counts: Partial<TrainingCounts>) => describeTrainingCounts(counts).join(" · ");

/** What the export left out. The import ignores `skipped`, so a file without it is fine too. */
function missingRows(text: string): string[] {
  try {
    return trainingFileNotes(text).missing;
  } catch {
    return [];
  }
}

/** Why a safety copy can't bring everything back, or null. Throws if `text` is no training file. */
function describeCopyProblem(text: string): string | null {
  const { missing, excess } = trainingFileNotes(text);
  if (excess.length > 0) {
    return `it can't be imported again because it is too large: ${excess.join(", ")}.`;
  }
  const parsed = parseTrainingBackup(text);
  // E.g. a set of an exercise that couldn't be exported: then the whole copy is refused.
  if (!parsed.ok) return `it can't be imported again. ${parsed.errors.slice(0, 3).join(" ")}`;
  if (missing.length > 0) {
    return `it can't bring everything back: ${missing.join(", ")} couldn't be exported.`;
  }
  return null;
}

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
    missing: missingRows(text),
    raw: JSON.parse(text),
  };
}

/**
 * Restores a training file (#637), the same steps as the task restore (TaskImport): the file is
 * checked as a whole, a preview compares it with the account, and on confirm the current training
 * data is downloaded before the server replaces it.
 */
export default function TrainingImport() {
  const queryClient = useQueryClient();
  const { data: currentCounts, isError: countsFailed, isPaused } = useDataCounts();

  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [inputKey, setInputKey] = useState(0);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<AccountWriteError | null>(null);
  /** Why the safety copy can't bring everything back; the import then needs a second confirm. */
  const [copyProblem, setCopyProblem] = useState<string | null>(null);

  function show(next: Stage) {
    setStage(next);
    setError(null);
    setCopyProblem(null);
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

  /** Downloads what is in the account now, unless there is nothing worth saving. */
  async function saveCopy(): Promise<{ saved: boolean; problem: string | null }> {
    // Read fresh: the cached counts may be older than the last change. Unknown counts as data, so no retries.
    const fresh = await queryClient
      .fetchQuery({
        queryKey: queryKeys.dataCounts,
        queryFn: () => getDataCounts(),
        staleTime: 0,
        retry: false,
      })
      .catch(() => undefined);
    if (fresh !== undefined && !hasTrainingData(fresh)) return { saved: false, problem: null };
    const { text } = await downloadTrainingBackup();
    // First, so a broken answer isn't taken for a copy.
    const problem = describeCopyProblem(text);
    downloadTextFile(backupFileName(new Date(), "training-before-import"), text);
    return { saved: true, problem };
  }

  async function handleConfirm() {
    if (stage.kind !== "preview" || importing) return;
    setImporting(true);
    setError(null);
    let sent = false;
    try {
      // Offline, the count would wait and the import would start by itself later.
      if (!onlineManager.isOnline()) throw offlineError();
      const copy = await saveCopy();
      if (copy.problem !== null && copyProblem === null) {
        setCopyProblem(copy.problem);
        return;
      }
      sent = true;
      // From here on "Nothing was imported yet" may be wrong, and a retry checks its own copy.
      setCopyProblem(null);
      const restored = await importTrainingBackup(stage.raw);
      announceDataReplaced("training");
      show({
        kind: "done",
        restored,
        savedCopy: !copy.saved ? "none" : copy.problem === null ? "complete" : "incomplete",
      });
      void queryClient.resetQueries();
    } catch (err) {
      if (!sent) {
        const { message } = describeAccountWriteError(
          err,
          "The safety copy couldn't be downloaded. Try again.",
        );
        setError({
          message: `Nothing was imported, your training data was not changed. ${message}`,
          details: [],
        });
        return;
      }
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
            {stage.savedCopy === "complete" && " Your previous training data was downloaded first."}
            {stage.savedCopy === "incomplete" &&
              " Your previous training data was downloaded first, but that copy can't bring everything back."}
          </p>
          <button
            type="button"
            onClick={() => show({ kind: "idle" })}
            aria-label="Done, training restore"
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
          {copyProblem !== null && (
            <p role="alert" className="text-xs text-warning">
              Nothing was imported yet. The safety copy was downloaded, but {copyProblem}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConfirm}
              disabled={importing}
              aria-label={
                importing
                  ? "Importing… training data"
                  : copyProblem !== null
                    ? "Replace anyway, training data"
                    : undefined
              }
              className="btn btn-error btn-sm"
            >
              {importing
                ? "Importing…"
                : copyProblem !== null
                  ? "Replace anyway"
                  : "Replace training data with this file"}
            </button>
            <button
              type="button"
              onClick={() => show({ kind: "idle" })}
              disabled={importing}
              aria-label="Cancel training restore"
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
