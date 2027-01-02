"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { deleteAllData } from "@/lib/api/data";
import { refetchAfterTimeout } from "@/lib/api/queries";
import { useDataCounts } from "@/hooks/useServerData";
import {
  describeAccountWriteError,
  type AccountWriteError,
} from "@/features/settings/lib/accountWriteError";
import { announceDataReplaced } from "@/features/settings/lib/dataReplaced";
import {
  allEntries,
  describeCounts,
  hasTrainingCounts,
  joinWords,
  nothingToDelete,
} from "@/features/settings/lib/describeCounts";

/**
 * "Danger zone" on /settings (#163): wipe every task, series and label, and the owner's
 * training data (#597).
 * The confirm step shows exactly what will be removed. Since #553 it deletes on the server (`DELETE /api/v1/data`, one transaction)
 * and then resets the whole query cache, so every screen loads the empty account.
 */
export default function DangerZoneSection() {
  const queryClient = useQueryClient();
  const { data: counts } = useDataCounts();

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState<AccountWriteError | null>(null);

  const isEmpty = counts !== undefined && nothingToDelete(counts);
  const withEntries = counts !== undefined && allEntries(counts) > 0;
  const withTraining = counts !== undefined && hasTrainingCounts(counts);

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAllData();
      announceDataReplaced("tasks", "training");
      setConfirming(false);
      setDeleted(true);
      void queryClient.resetQueries();
    } catch (err) {
      // Everything on screen may be out of date now; an empty key matches every query.
      refetchAfterTimeout(queryClient, err, []);
      setError(
        describeAccountWriteError(
          err,
          "Couldn't delete your data — nothing was changed. Try again.",
        ),
      );
    } finally {
      setDeleting(false);
    }
  }

  function startConfirm() {
    setDeleted(false);
    setError(null);
    setConfirming(true);
  }

  return (
    <section className="flex flex-col gap-4 surface-panel border-error/40 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-mono text-eyebrow text-error uppercase">Danger zone</h2>
        <p className="text-xs text-subtle">
          Permanently delete all{" "}
          {joinWords([
            "tasks",
            "recurring series",
            "labels",
            ...(withEntries ? ["dashboard entries"] : []),
            ...(withTraining ? ["training data"] : []),
          ])}{" "}
          from your account.
        </p>
      </div>

      {deleted && (
        <p className="rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-base-content/70">
          All data deleted.
        </p>
      )}

      {confirming && counts !== undefined ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-base-300 p-3">
          <p className="text-xs text-base-content/70">
            This permanently deletes{" "}
            <span className="font-mono text-base-content">{describeCounts(counts)}</span> from your
            account on the server. It can&apos;t be undone.
            {withTraining &&
              " A backup doesn't contain your training data: save it first with “Export training”."}
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="btn btn-error btn-sm"
            >
              {deleting ? "Deleting…" : "Yes, delete everything"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={deleting}
              aria-label="Cancel deleting all data"
              className="btn btn-ghost btn-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={startConfirm}
            disabled={counts === undefined || isEmpty}
            className="btn btn-outline btn-error btn-sm gap-1"
          >
            <Trash2 size={14} />
            Delete all data
          </button>
          {isEmpty && <span className="text-xs text-subtle">Nothing to delete.</span>}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-error">
          {error.message}
        </p>
      )}
    </section>
  );
}
