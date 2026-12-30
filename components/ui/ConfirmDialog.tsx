"use client";

import { useEffect, useId, useRef, useState } from "react";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  text: string;
  cancelLabel?: string;
  /** The red button, and what it says while `onConfirm` runs. */
  confirm: { label: string; busy: string };
  /** Does it; a rejection keeps the dialog open and shows `errorText(cause)`. */
  onConfirm: () => Promise<void>;
  errorText: (cause: unknown) => string;
  onClose: () => void;
};

/**
 * Asks before something is deleted or discarded (#572, #573). A native modal dialog: focus
 * trapped and first on Cancel, Escape closes.
 */
export default function ConfirmDialog({
  open,
  title,
  text,
  cancelLabel = "Cancel",
  confirm,
  onConfirm,
  errorText,
  onClose,
}: ConfirmDialogProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close?.();
  }, [open]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      // Stays busy: the page is on its way, and a second tap must not do it again.
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onClose={() => {
        setError(null);
        setBusy(false);
        onClose();
      }}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      className="m-auto w-[min(100%-1.5rem,28rem)] rounded-box bg-base-200 p-0 text-base-content shadow-overlay backdrop:bg-black/50"
    >
      {open && (
        <div className="flex flex-col gap-4 p-5">
          <h2 id={`${id}-title`} className="text-lg font-medium break-words">
            {title}
          </h2>
          <p id={`${id}-text`} className="text-sm text-muted">
            {text}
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
              {cancelLabel}
            </button>
            <button
              type="button"
              className="btn btn-error min-h-11 flex-1"
              disabled={busy}
              onClick={() => void run()}
            >
              {busy ? confirm.busy : confirm.label}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
