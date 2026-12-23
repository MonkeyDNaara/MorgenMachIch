"use client";

import { useEffect, useRef, useState } from "react";
import { deleteTraining, TrainingRequestError } from "@/features/training/lib/trainingApi";
import type { Training } from "@/lib/types/training";

type DeleteTrainingDialogProps = {
  open: boolean;
  training: Training;
  onDeleted: () => void;
  onClose: () => void;
  fetchImpl?: typeof fetch;
};

/**
 * "Delete “…”?" (#572): past sessions stay, an open one is discarded, and the dialog says so.
 * A native modal dialog: focus trapped, Escape closes.
 */
export default function DeleteTrainingDialog({
  open,
  training,
  onDeleted,
  onClose,
  fetchImpl,
}: DeleteTrainingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close?.();
  }, [open]);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await deleteTraining(training.id, fetchImpl);
      onDeleted();
    } catch (cause) {
      // Already deleted, e.g. in another tab: that is what was asked for.
      if (cause instanceof TrainingRequestError && cause.status === 404) return onDeleted();
      setError("The training could not be deleted. Check the connection and try again.");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="delete-training-title"
      aria-describedby="delete-training-text"
      onClose={() => {
        setError(null);
        onClose();
      }}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      className="m-auto w-[min(100%-1.5rem,28rem)] rounded-box bg-base-200 p-0 text-base-content shadow-overlay backdrop:bg-black/50"
    >
      {open && (
        <div className="flex flex-col gap-4 p-5">
          <h2 id="delete-training-title" className="text-lg font-medium break-words">
            Delete “{training.name}”?
          </h2>
          <p id="delete-training-text" className="text-sm text-muted">
            Its past sessions still count in your stats.
            {training.openWorkoutId && " The session you started and did not finish is discarded."}
          </p>
          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-outline min-h-11 flex-1"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-error min-h-11 flex-1"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
