"use client";

import { useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { downloadBackup, getDataCounts, importBackup, type DataCounts } from "@/lib/api/data";
import { offlineError } from "@/lib/api/client";
import { queryKeys, refetchAfterTimeout } from "@/lib/api/queries";
import { backupFileName, parseBackup, type BackupFile } from "@/lib/domain/backup";
import { describeEntries } from "@/features/settings/lib/describeCounts";
import { useDataCounts } from "@/hooks/useServerData";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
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
  | { kind: "done"; restored: BackupCounts; added: number; savedSafetyBackup: boolean };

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
 * "Restore from backup" on /settings (#162). Flow: pick a file -> a file over the server's
 * limit is refused at once, otherwise it is parsed and validated as a whole (rejected with a
 * list of problems if anything is wrong) -> a preview compares the file with the account
 * now -> on confirm, the account is downloaded as a safety backup and then replaced on the
 * server in one transaction (`PUT /api/v1/backup`, #553). Afterwards the whole query cache
 * is reset, so every screen loads the imported data.
 */
export default function ImportSection() {
  const queryClient = useQueryClient();
  const { data: currentCounts, isError: countsFailed, isPaused } = useDataCounts();

  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  // Bumped to remount the file input, so choosing the same file again
  // after a rejection or cancel still fires a change event.
  const [inputKey, setInputKey] = useState(0);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<AccountWriteError | null>(null);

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
        : { kind: "rejected", fileName: file.name, errors: result.errors },
    );
    setInputKey((key) => key + 1);
  }

  function reset() {
    setStage({ kind: "idle" });
    setError(null);
    setInputKey((key) => key + 1);
  }

  async function handleConfirm() {
    if (stage.kind !== "preview" || importing) return;
    setImporting(true);
    setError(null);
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
      if (hasData) {
        const { text } = await downloadBackup();
        downloadTextFile(backupFileName(new Date(), "before-import"), text);
      }

      const counts = await importBackup(stage.raw);
      const inFile = stage.backup.data.tasks.length;
      setStage({
        kind: "done",
        savedSafetyBackup: hasData,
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
      // Everything on screen may be out of date now; an empty key matches every query.
      refetchAfterTimeout(queryClient, err, []);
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
    <section className="flex flex-col gap-4 surface-panel p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-mono text-eyebrow text-muted uppercase">Restore from backup</h2>
        <p className="text-xs text-subtle">
          Import a backup file exported from this app. It replaces all tasks, recurring series and
          labels in your account.
        </p>
      </div>

      {stage.kind === "done" ? (
        <div className="flex flex-col gap-3">
          <p className="rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-base-content/70">
            Import complete — {describe(stage.restored)} restored
            {stage.added > 0 &&
              `, ${stage.added} upcoming ${stage.added === 1 ? "task" : "tasks"} added`}
            .
            {stage.savedSafetyBackup &&
              " Your previous data was downloaded first as a safety backup."}
          </p>
          <button type="button" onClick={reset} className="btn btn-ghost btn-sm self-start">
            Done
          </button>
        </div>
      ) : (
        <>
          {(stage.kind === "idle" || stage.kind === "rejected") && (
            // A styled label instead of the native file button, whose text
            // follows the browser language ("Datei auswählen") (#240).
            <div className="flex flex-wrap items-center gap-3">
              <label className="btn btn-sm cursor-pointer gap-1.5 border-0 bg-base-300 shadow-raised-sm has-[:focus-visible]:shadow-focus">
                <Upload size={14} />
                Choose backup file…
                <input
                  key={inputKey}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
              <span className="font-mono text-meta text-subtle">.json from Export backup</span>
            </div>
          )}

          {stage.kind === "rejected" && (
            <div className="flex flex-col gap-2 rounded-lg border border-error/40 bg-error/5 p-3">
              <p className="text-xs font-medium text-error">
                Couldn&apos;t import {stage.fileName} — nothing was changed.
              </p>
              <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-base-content/70">
                {stage.errors.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            </div>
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

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={importing}
                  className="btn btn-error btn-sm"
                >
                  {importing ? "Importing…" : "Replace everything with this file"}
                </button>
                <button
                  type="button"
                  onClick={reset}
                  disabled={importing}
                  className="btn btn-ghost btn-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {error && (
        <div role="alert" className="flex flex-col gap-1 text-xs text-error">
          <p>{error.message}</p>
          {error.details.length > 0 && (
            <ul className="flex list-disc flex-col gap-1 pl-4 text-base-content/70">
              {error.details.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
