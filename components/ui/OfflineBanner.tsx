"use client";

import { WifiOff } from "lucide-react";
import { useOnline } from "@/hooks/useOnline";

/**
 * Says that the app is offline (#549, decision 4 of #314): loaded data stays on screen, an app
 * opened offline has none yet (#564), and changes are refused until the connection is back. Placed like the toast, but at
 * the top, so both can show at once.
 */
export default function OfflineBanner() {
  const online = useOnline();
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top))] z-50 flex justify-center px-4"
    >
      {!online && (
        <p className="flex items-center gap-2 rounded-full border border-line-strong bg-base-300 px-4 py-2 text-sm shadow-overlay">
          <WifiOff aria-hidden size={16} strokeWidth={1.8} />
          <span>
            You&apos;re offline — your data loads and saves again once you&apos;re back online.
          </span>
        </p>
      )}
    </div>
  );
}
