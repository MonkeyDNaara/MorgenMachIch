"use client";

import { useEffect } from "react";
import Link from "next/link";
import StatusPage from "@/components/ui/StatusPage";

/**
 * Route-level error boundary (#177): catches errors thrown while
 * rendering any app page, keeps the nav rail from the app layout, and
 * offers a retry.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <StatusPage
      code="Oops"
      title="Something went wrong"
      description="The page hit an unexpected error. Try again — if it keeps happening, reload the page or export a backup from Settings."
    >
      <div className="flex gap-2">
        <button type="button" onClick={reset} className="btn btn-primary btn-sm cursor-pointer">
          Try again
        </button>
        <Link href="/today" className="btn btn-ghost btn-sm cursor-pointer">
          Go to Today
        </Link>
      </div>
      <details className="w-full max-w-md text-left text-xs text-subtle">
        <summary className="cursor-pointer text-center">Technical details</summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-box surface-sunken p-3 font-mono">
          {`${error.name}: ${error.message}`}
          {error.digest ? `\ndigest: ${error.digest}` : ""}
        </pre>
      </details>
    </StatusPage>
  );
}
