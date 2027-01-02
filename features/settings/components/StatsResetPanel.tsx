"use client";

import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { patchSettings } from "@/lib/api/data";
import { queryKeys } from "@/lib/api/queries";
import { useSettings } from "@/hooks/useServerData";
import LoadError from "@/components/ui/LoadError";
import { APP_LOCALE } from "@/lib/constants/locale";
import { startOfLocalDay } from "@/features/stats/lib/stats";

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString(APP_LOCALE, { day: "numeric", month: "short", year: "numeric" });

function StatsCard({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="stats-card" className="flex flex-col gap-3 surface-panel p-4">
      <h2 id="stats-card" className="font-mono text-eyebrow text-muted uppercase">
        Stats
      </h2>
      {children}
    </section>
  );
}

/**
 * "Reset stats" in the "Stats" card of Settings (#226, #670): sets a stats start date so
 * /stats and the streak badge only count completions from today on. No
 * task is changed, so it is fully reversible with "Count all history
 * again" — which is why that side needs no confirm, while the reset asks
 * once. Since #553 the date lives only on the server (`PATCH /api/v1/settings`).
 */
export default function StatsResetPanel() {
  const queryClient = useQueryClient();
  const settingsQuery = useSettings();
  const settings = settingsQuery.data;
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(statsSince: string | null) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      queryClient.setQueryData(queryKeys.settings, await patchSettings({ statsSince }));
      setConfirming(false);
    } catch {
      setError("Couldn't save — try again.");
    } finally {
      setSaving(false);
    }
  }

  if (settings === undefined) {
    return (
      <StatsCard>
        {settingsQuery.isError ? (
          <LoadError
            compact
            message={settingsQuery.error.message}
            onRetry={() => settingsQuery.refetch()}
          />
        ) : (
          <p className="text-xs text-subtle">Loading…</p>
        )}
      </StatsCard>
    );
  }
  const today = startOfLocalDay(new Date()).toISOString();

  return (
    <StatsCard>
      <p className="text-xs text-subtle">
        {settings.statsSince
          ? `Stats count from ${formatDay(settings.statsSince)}. Earlier completions are kept, just not counted.`
          : "Stats count every task you've ever completed."}
      </p>

      {settings.statsSince ? (
        <div>
          <button
            type="button"
            onClick={() => save(null)}
            disabled={saving}
            className="btn btn-ghost btn-sm"
          >
            Count all history again
          </button>
        </div>
      ) : confirming ? (
        <div className="flex flex-col gap-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
          <p className="text-xs text-base-content/70">
            Streaks, the heatmap and all charts will start fresh from today ({formatDay(today)}).
            Your tasks are not changed, and you can count all history again at any time.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => save(today)}
              disabled={saving}
              className="btn btn-primary btn-sm"
            >
              Reset stats
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              aria-label="Cancel stats reset"
              className="btn btn-ghost btn-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="btn btn-ghost btn-sm gap-1"
          >
            <RotateCcw size={14} aria-hidden />
            Reset stats…
          </button>
        </div>
      )}

      {error && <p className="text-xs text-error">{error}</p>}
    </StatsCard>
  );
}
