"use client";

import { useState, useSyncExternalStore } from "react";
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
import StatsResetPanel from "@/features/settings/components/StatsResetPanel";

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString(APP_LOCALE, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The "Data" section of /settings (#161): what's stored, when it was last
 * backed up, and the export button. Import has its own section
 * (ImportSection, #162), and delete-all is the DangerZoneSection (#163). Since #553 the
 * counts and the export come from the server.
 */
export default function DataSection() {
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

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setTooLarge(false);
    try {
      const { text, fileName } = await downloadBackup();
      const now = new Date();
      downloadTextFile(fileName ?? backupFileName(now), text);
      writeLastExportedAt(now.toISOString());
      setTooLarge(isTooLargeToImport(text));
    } catch (err) {
      // Same rule as import / delete-all (#554): offline, 401, 403, 429 keep the API's message.
      setError(describeAccountWriteError(err, "Couldn't export your data — try again.").message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="flex flex-col gap-4 surface-panel p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-mono text-eyebrow text-muted uppercase">Data</h2>
        <p className="text-xs text-subtle">
          Your tasks, recurring series and labels are stored in your account. Export a backup to
          keep your own copy.
          {counts !== undefined &&
            hasTrainingCounts(counts) &&
            " Trainings, sessions and exercises are not part of the backup: export them under “Training data”."}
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
      {error && <p className="text-xs text-error">{error}</p>}

      <StatsResetPanel />
    </section>
  );
}
