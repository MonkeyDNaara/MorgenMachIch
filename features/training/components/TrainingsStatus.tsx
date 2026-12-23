import { RefreshCw, TriangleAlert } from "lucide-react";

/** The shared loading and error states of the training list and the editor (#510, #572). */
export function TrainingsLoading() {
  return (
    <div role="status" aria-live="polite">
      <div className="h-28 animate-pulse rounded-box surface-sunken" />
      <span className="sr-only">Loading trainings…</span>
    </div>
  );
}

export function TrainingsError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 surface-panel p-5">
      <p className="flex items-center gap-2 font-medium">
        <TriangleAlert size={18} strokeWidth={1.8} className="text-error" aria-hidden />
        Trainings could not be loaded
      </p>
      <p className="text-sm text-muted">{message}</p>
      <button type="button" className="btn btn-outline min-h-11 gap-1.5" onClick={onRetry}>
        <RefreshCw size={16} strokeWidth={1.8} aria-hidden />
        Try again
      </button>
    </div>
  );
}
