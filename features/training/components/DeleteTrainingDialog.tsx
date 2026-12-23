"use client";

import ConfirmDialog from "@/features/training/components/ConfirmDialog";
import { deleteTraining, TrainingRequestError } from "@/features/training/lib/trainingApi";
import type { Training } from "@/lib/types/training";

type DeleteTrainingDialogProps = {
  open: boolean;
  training: Training;
  onDeleted: () => void;
  onClose: () => void;
  fetchImpl?: typeof fetch;
};

/** "Delete “…”?" (#572): past sessions stay, an open one is discarded, and the text says so. */
export default function DeleteTrainingDialog({
  open,
  training,
  onDeleted,
  onClose,
  fetchImpl,
}: DeleteTrainingDialogProps) {
  async function remove() {
    try {
      await deleteTraining(training.id, fetchImpl);
    } catch (cause) {
      // Already deleted, e.g. in another tab: that is what was asked for.
      if (!(cause instanceof TrainingRequestError && cause.status === 404)) throw cause;
    }
    onDeleted();
  }

  return (
    <ConfirmDialog
      open={open}
      title={`Delete “${training.name}”?`}
      text={`Its past sessions still count in your stats.${
        training.openWorkoutId ? " The session you started and did not finish is discarded." : ""
      }`}
      confirm={{ label: "Delete", busy: "Deleting…" }}
      onConfirm={remove}
      errorText={() => "The training could not be deleted. Check the connection and try again."}
      onClose={onClose}
    />
  );
}
