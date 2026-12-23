"use client";

import ConfirmDialog from "@/features/training/components/ConfirmDialog";
import { TrainingRequestError } from "@/features/training/lib/trainingApi";

type DiscardSessionDialogProps = {
  open: boolean;
  name: string;
  /** Discards the session and leaves or updates the page. */
  onDiscard: () => Promise<void>;
  onClose: () => void;
};

/** "Discard this session?" (#573), from the training's card and from the session itself. */
export default function DiscardSessionDialog({
  open,
  name,
  onDiscard,
  onClose,
}: DiscardSessionDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title="Discard this session?"
      text={`What you entered in “${name}” is not kept, and the session does not count in your stats. The training itself stays.`}
      confirm={{ label: "Discard", busy: "Discarding…" }}
      onConfirm={onDiscard}
      errorText={(cause) =>
        cause instanceof TrainingRequestError && cause.status === 409
          ? cause.message
          : "The session could not be discarded. Check the connection and try again."
      }
      onClose={onClose}
    />
  );
}
