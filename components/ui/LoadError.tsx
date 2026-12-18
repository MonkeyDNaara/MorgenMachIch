import { CloudOff } from "lucide-react";

/**
 * A list that could not be loaded (#549): never a blank screen — the reason (the API's
 * message) and a way to try again. Same layout as `EmptyState`; `compact` for narrow columns.
 */
export default function LoadError({
  message,
  onRetry,
  compact = false,
}: {
  message: string;
  onRetry: () => unknown;
  compact?: boolean;
}) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-center text-center ${compact ? "gap-2 px-2 py-6" : "gap-3 px-4 py-12"}`}
    >
      <span
        aria-hidden
        className={`flex items-center justify-center rounded-xl surface-sunken text-subtle ${
          compact ? "size-9" : "size-11"
        }`}
      >
        <CloudOff size={compact ? 16 : 20} strokeWidth={1.8} />
      </span>
      <p className={`font-medium ${compact ? "text-sm" : "text-body"}`}>Couldn&apos;t load this.</p>
      <p className={`max-w-xs text-subtle ${compact ? "text-xs" : "text-sm"}`}>{message}</p>
      <button type="button" className="btn btn-outline btn-sm min-h-11" onClick={() => onRetry()}>
        Try again
      </button>
    </div>
  );
}
