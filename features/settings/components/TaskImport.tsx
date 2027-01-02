"use client";

import { useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import {
  ImportError,
  ImportFilePicker,
  RejectedFile,
} from "@/features/settings/components/ImportParts";
import { downloadBackup, getDataCounts, importBackup, type DataCounts } from "@/lib/api/data";
import { offlineError } from "@/lib/api/client";
import { queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import { backupFileName, parseBackup, type BackupFile } from "@/lib/domain/backup";
import { describeEntries } from "@/features/settings/lib/describeCounts";
import { useDataCounts } from "@/hooks/useServerData";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import { isTooLargeToImport } from "@/features/settings/lib/importSize";
import { announceDataReplaced } from "@/features/settings/lib/dataReplaced";
import { isTrainingFile } from "@/features/settings/lib/trainingFile";
import {
  describeAccountWriteError,
  formatMegabytes,
  type AccountWriteError,
} from "@/features/settings/lib/accountWriteError";
import { APP_LOCALE } from "@/lib/constants/locale";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";

type Stage =
  | { kind: "idle" }
  | { kind: "rejected"; fileName: string; errors: string[] }
  // `raw` is the file's JSON as written: the server parses it itself (#553).
  | { kind: "preview"; fileName: string; backup: BackupFile; raw: unknown }
  // `added`: upcoming occurrences the server created for the imported series.
  | {
      kind: "done";
      restored: BackupCounts;
      added: number;
      safetyBackup: "none" | "importable" | "tooLarge";
    };

/** What an import replaces: suggestions and waiting items stay, so they aren't shown (#426). */
type BackupCounts = Omit<DataCounts, "dashboardItems">;

function describe(counts: BackupCounts): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return [
    plural(counts.tasks, "task", "tasks"),
    plural(counts.taskSeries, "recurring series", "recurring series"),
    plural(counts.labels, "label", "labels"),
    ...(counts.dashboardEntries > 0 ? [describeEntries(counts.dashboardEntries)] : []),
  ].join(" · ");
}

function isEmpty(counts: BackupCounts): boolean {
  return (
    counts.tasks === 0 &&
    counts.taskSeries === 0 &&
    counts.labels === 0 &&
    counts.dashboardEntries === 0
  );
}

/**
 * The restore of the "Tasks" block on /settings (#162). Flow: pick a file -> a file over the
 * server's limit is refused at once, otherwise it is parsed and validated as a whole (rejected with
 * a list of problems if anything is wrong) -> a preview compares the file with the account now -> on
 * confirm, the account is downloaded as a safety backup and then replaced on the server in one
 * transaction (`PUT /api/v1/backup`, #553). A safety backup above the import limit needs a second
 * confirm first (#662). Afterwards the whole query cache is reset, so every screen loads the
 * imported data.
 */
export default function TaskImport({ isOwner = false }: { isOwner?: boolean }) {
  const queryClient = useQueryClient();
  const { data: currentCounts, isError: countsFailed, isPaused } = useDataCounts();

  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  // Bumped to remount the file input, so choosing the same file again
  // after a rejection or cancel still fires a change event.
  const [inputKey, setInputKey] = useState(0);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<AccountWriteError | null>(null);
  /** The safety backup is too large to be imported; the import then needs a second confirm. */
  const [copyTooLarge, setCopyTooLarge] = useState(false);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);

    if (file.size > MAX_IMPORT_BYTES) {
      const limit = formatMegabytes(MAX_IMPORT_BYTES);
      setStage({
        kind: "rejected",
        fileName: file.name,
        errors: [`The file is ${formatMegabytes(file.size)} — backups can be at most ${limit}.`],
      });
      setInputKey((key) => key + 1);
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      setStage({ kind: "rejected", fileName: file.name, errors: ["Couldn't read that file."] });
      setInputKey((key) => key + 1);
      return;
    }

    const result = parseBackup(text);
    setStage(
      result.ok
        ? { kind: "preview", fileName: file.name, backup: result.backup, raw: JSON.parse(text) }
        : {
            kind: "rejected",
            fileName: file.name,
            // Only the owner has a "Training" block to send them to.
            errors:
              isOwner && isTrainingFile(text)
                ? ['This is a training file. Restore it under "Training" in "Backup and restore".']
                : result.errors,
          },
    );
    setInputKey((key) => key + 1);
  }

  function reset() {
    setStage({ kind: "idle" });
    setError(null);
    setCopyTooLarge(false);
    setInputKey((key) => key + 1);
  }

  async function handleConfirm() {
    if (stage.kind !== "preview" || importing) return;
    setImporting(true);
    setError(null);
    let sent = false;
    try {
      // Offline, the count below would wait and the import would start by itself later.
      if (!onlineManager.isOnline()) throw offlineError();
      // Safety net first: if this download can't be produced, nothing has
      // been replaced yet. An empty account has nothing worth saving. The
      // counts are read fresh here (the cached ones may be older than the
      // last change); unknown counts are treated as "has data".
      const fresh = await queryClient
        .fetchQuery({
          queryKey: queryKeys.dataCounts,
          queryFn: () => getDataCounts(),
          staleTime: 0,
        })
        .catch(() => undefined);
      const hasData = fresh === undefined || !isEmpty(fresh);
      let tooLarge = false;
      if (hasData) {
        const { text } = await downloadBackup();
        downloadTextFile(backupFileName(new Date(), "before-import"), text);
        tooLarge = isTooLargeToImport(text);
        if (tooLarge && !copyTooLarge) {
          setCopyTooLarge(true);
          return;
        }
      }

      // From here on "Nothing was imported yet" may be wrong, and a retry checks its own backup.
      setCopyTooLarge(false);
      sent = true;
      const counts = await importBackup(stage.raw);
      announceDataReplaced("tasks");
      const inFile = stage.backup.data.tasks.length;
      setStage({
        kind: "done",
        safetyBackup: !hasData ? "none" : tooLarge ? "tooLarge" : "importable",
        restored: {
          ...counts,
          tasks: Math.min(counts.tasks, inFile),
          // A file before v4 has none and leaves the account's entries alone.
          dashboardEntries: stage.backup.data.dashboardEntries?.length ?? 0,
        },
        added: Math.max(0, counts.tasks - inFile),
      });
      void queryClient.resetQueries();
    } catch (err) {
      // A sent import may have replaced everything on screen; an empty key matches every query.
      // The safety backup changes nothing, and loading all again would repeat a slow read (#663).
      if (sent) refetchAfterTimeout(queryClient, err, []);
      setError(
        describeAccountWriteError(
          err,
          "Import failed — your existing data was not changed. Try again.",
        ),
      );
    } finally {
      setImporting(false);
    }
  }

  const replacesEntries =
    stage.kind === "preview" &&
    stage.backup.data.dashboardEntries !== undefined &&
    currentCounts !== undefined &&
    currentCounts.dashboardEntries > 0;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-subtle">
        Import a backup file exported from this app. It replaces all tasks, recurring series and
        labels in your account.
      </p>

      {stage.kind === "done" ? (
        <div className="flex flex-col gap-3">
          <p
            role="status"
            className="rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-base-content/70"
          >
            Import complete — {describe(stage.restored)} restored
            {stage.added > 0 &&
              `, ${stage.added} upcoming ${stage.added === 1 ? "task" : "tasks"} added`}
            .
            {stage.safetyBackup === "importable" &&
              " Your previous data was downloaded first as a safety backup."}
            {stage.safetyBackup === "tooLarge" &&
              " Your previous data was downloaded first, but that file is too large to be imported."}
          </p>
          <button
            type="button"
            onClick={reset}
            aria-label="Done, tasks restore"
            className="btn btn-ghost btn-sm self-start"
          >
            Done
          </button>
        </div>
      ) : (
        <>
          {(stage.kind === "idle" || stage.kind === "rejected") && (
            <ImportFilePicker
              label="Choose backup file…"
              hint=".json from Export backup"
              inputKey={inputKey}
              onChange={handleFileChange}
            />
          )}

          {stage.kind === "rejected" && (
            <RejectedFile fileName={stage.fileName} errors={stage.errors} />
          )}

          {stage.kind === "preview" && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 rounded-lg surface-sunken p-3 font-mono text-xs">
                <p className="text-subtle">{stage.fileName}</p>
                <p>
                  <span className="text-subtle">In the file: </span>
                  {describe({
                    tasks: stage.backup.data.tasks.length,
                    taskSeries: stage.backup.data.taskSeries.length,
                    labels: stage.backup.data.labels.length,
                    dashboardEntries: stage.backup.data.dashboardEntries?.length ?? 0,
                  })}
                </p>
                <p className="text-subtle">
                  Exported{" "}
                  {new Date(stage.backup.exportedAt).toLocaleString(APP_LOCALE, {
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

              <p className="text-xs text-muted">
                {currentCounts !== undefined && isEmpty(currentCounts)
                  ? "Your account is empty, so nothing will be overwritten."
                  : `Replacing deletes all ${replacesEntries ? "tasks, recurring series, labels and dashboard entries" : "tasks, recurring series and labels"} in your account on the server. They are downloaded first as a safety backup.`}
              </p>

              {copyTooLarge && (
                <p role="alert" className="text-xs text-warning">
                  Nothing was imported yet. The safety backup was downloaded, but it can&apos;t be
                  imported again because it is more than {formatMegabytes(MAX_IMPORT_BYTES)}.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={importing}
                  aria-label={
                    importing
                      ? "Importing… tasks"
                      : copyTooLarge
                        ? "Replace anyway, tasks"
                        : undefined
                  }
                  className="btn btn-error btn-sm"
                >
                  {importing
                    ? "Importing…"
                    : copyTooLarge
                      ? "Replace anyway"
                      : "Replace everything with this file"}
                </button>
                <button
                  type="button"
                  onClick={reset}
                  disabled={importing}
                  aria-label="Cancel tasks restore"
                  className="btn btn-ghost btn-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {error && <ImportError error={error} />}
    </div>
  );
}
