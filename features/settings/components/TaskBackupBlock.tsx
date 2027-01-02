"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import { downloadBackup } from "@/lib/api/data";
import { backupFileName } from "@/lib/domain/backup";
import { describeEntries, hasTrainingCounts } from "@/features/settings/lib/describeCounts";
import { useDataCounts } from "@/hooks/useServerData";
import { downloadTextFile } from "@/features/settings/lib/downloadFile";
import {
  describeAccountWriteError,
  formatMegabytes,
} from "@/features/settings/lib/accountWriteError";
import { isTooLargeToImport } from "@/features/settings/lib/importSize";
import {
  readLastExportedAt,
  subscribeLastExportedAt,
  writeLastExportedAt,
} from "@/features/settings/lib/lastExported";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";
import { APP_LOCALE } from "@/lib/constants/locale";
import TaskImport from "@/features/settings/components/TaskImport";
import { subscribeDataReplaced } from "@/features/settings/lib/dataReplaced";

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString(APP_LOCALE, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The "Tasks" block of "Backup and restore" on /settings (#161, #670): what's stored, when it was
 * last backed up, the export button and the restore (TaskImport, #162). Delete-all is the
 * DangerZoneSection (#163). Since #553 the counts and the export come from the server.
 */
export default function TaskBackupBlock({ isOwner = false }: { isOwner?: boolean }) {
  const { data: counts, isError } = useDataCounts();
  // undefined on the server / first client render, then the stored value —
  // useSyncExternalStore keeps that hydration-safe.
  const lastExportedAt = useSyncExternalStore(
    subscribeLastExportedAt,
    readLastExportedAt,
    () => undefined,
  );

  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Whether the last exported file is above the import limit. */
  const [tooLarge, setTooLarge] = useState(false);

  /** Imports and deletes so far: an export that one of them overtakes has nothing left to say. */
  const replaced = useRef(0);

  useEffect(
    () =>
      subscribeDataReplaced("tasks", () => {
        replaced.current += 1;
        setTooLarge(false);
      }),
    [],
  );

  async function handleExport() {
    if (exporting) return;
    const replacedBefore = replaced.current;
    setExporting(true);
    setError(null);
    setTooLarge(false);
    try {
      const { text, fileName } = await downloadBackup();
      const now = new Date();
      downloadTextFile(fileName ?? backupFileName(now), text);
      writeLastExportedAt(now.toISOString());
      if (replaced.current === replacedBefore) setTooLarge(isTooLargeToImport(text));
    } catch (err) {
      // Same rule as import / delete-all (#554): offline, 401, 403, 429 keep the API's message.
      setError(describeAccountWriteError(err, "Couldn't export your data — try again.").message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div role="group" aria-labelledby="backup-tasks" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="backup-tasks" className="text-heading font-semibold">
          Tasks
        </h3>
        <p className="text-xs text-subtle">
          Your tasks, recurring series and labels are stored in your account. Export a backup to
          keep your own copy.
          {isOwner &&
            counts !== undefined &&
            hasTrainingCounts(counts) &&
            " Trainings, sessions and exercises are not part of this backup: they have their own file under “Training”."}
        </p>
      </div>

      <p className="font-mono text-xs text-muted">
        {counts === undefined
          ? isError
            ? "Couldn't load the counts."
            : "Loading…"
          : `${counts.tasks} ${counts.tasks === 1 ? "task" : "tasks"} · ${counts.taskSeries} recurring series · ${counts.labels} ${counts.labels === 1 ? "label" : "labels"}${counts.dashboardEntries > 0 ? ` · ${describeEntries(counts.dashboardEntries)}` : ""}`}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          aria-label={exporting ? "Exporting… tasks" : undefined}
          className="btn btn-primary btn-sm gap-1"
        >
          <Download size={14} />
          {exporting ? "Exporting…" : "Export backup"}
        </button>
        <span className="text-xs text-subtle">
          {lastExportedAt === undefined
            ? ""
            : lastExportedAt === null
              ? "Last exported: never (in this browser)"
              : `Last exported: ${formatTimestamp(lastExportedAt)} (in this browser)`}
        </span>
      </div>

      {tooLarge && (
        <p role="alert" className="text-xs text-warning">
          The file was downloaded, but it&apos;s too large to be imported: more than{" "}
          {formatMegabytes(MAX_IMPORT_BYTES)}.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}

      <TaskImport isOwner={isOwner} />
    </div>
  );
}
