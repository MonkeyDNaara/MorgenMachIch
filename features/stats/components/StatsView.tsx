"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { patchSettings } from "@/lib/api/data";
import { firstLoadError, queryKeys } from "@/lib/api/queries";
import { useLabels, useSettings, useTasks } from "@/hooks/useServerData";
import { useToast } from "@/components/ui/ToastProvider";
import LoadError from "@/components/ui/LoadError";
import { APP_LOCALE } from "@/lib/constants/locale";
import {
  applyStatsStart,
  completionsByDay,
  completionsByLabel,
  dailySeries,
  onTimeRate,
  periodStart,
  periodTotals,
  streakSummary,
  weeklySeries,
  yearHeatmap,
  type StatsPeriod,
} from "@/features/stats/lib/stats";
import StreakHero from "@/features/stats/components/StreakHero";
import StatCard from "@/features/stats/components/StatCard";
import YearHeatmap from "@/features/stats/components/YearHeatmap";
import PeriodSelect from "@/features/stats/components/PeriodSelect";
import PeriodBarChart from "@/features/stats/components/PeriodBarChart";
import LabelBreakdown from "@/features/stats/components/LabelBreakdown";
import PageHeader from "@/components/ui/PageHeader";
import OnTimeRate from "@/features/stats/components/OnTimeRate";

const PERIOD_CAPTIONS = { "7d": "last 7 days", "30d": "last 30 days", all: "all time" } as const;

const PERIODS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "all", label: "All" },
] as const;

const COLUMN = "mx-auto flex w-full max-w-5xl flex-col gap-5 p-6";

/** The title stays while the numbers load or can't be loaded (#574). */
function Header({ meta }: { meta: ReactNode }) {
  return <PageHeader className="pt-2 pb-2" title="Stats / Tasks" meta={meta} />;
}

const DEFAULT_META = "Built from the tasks you've completed.";

/**
 * /stats/tasks (#215, #574): streak hero + best streak / this week / this month, then
 * the year heatmap (#216), the completions bar chart with its period
 * switch (#217) and, next to it, the label breakdown and on-time rate
 * (#218), which follow the same period. Reads the server's tasks, labels and
 * settings (#553); a task completed anywhere updates the shared cache, so the
 * numbers follow right away.
 */
export default function StatsView() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const tasksQuery = useTasks();
  const settingsQuery = useSettings();
  const { data: labels } = useLabels();
  const tasks = tasksQuery.data;
  const settings = settingsQuery.data;
  const statsSince = settings?.statsSince ?? null;
  // The stats start date (#226) is applied once here; everything below
  // works on the already-filtered list.
  const counted = useMemo(() => applyStatsStart(tasks ?? [], statsSince), [tasks, statsSince]);
  const byDay = useMemo(() => completionsByDay(counted), [counted]);
  // Shared by the bar chart and (#218) the label breakdown.
  const [period, setPeriod] = useState<StatsPeriod>("7d");
  const [saving, setSaving] = useState(false);

  if (tasks === undefined || settings === undefined) {
    const failed = firstLoadError(tasksQuery, settingsQuery);
    return (
      <div className={COLUMN}>
        <Header meta={DEFAULT_META} />
        {failed ? (
          <LoadError message={failed.message} onRetry={failed.retry} />
        ) : (
          <p className="p-8 text-center text-faint">Loading…</p>
        )}
      </div>
    );
  }

  async function countAllHistory() {
    if (saving) return;
    setSaving(true);
    try {
      queryClient.setQueryData(queryKeys.settings, await patchSettings({ statsSince: null }));
    } catch {
      notify("Couldn't save — try again.");
    } finally {
      setSaving(false);
    }
  }

  const now = new Date();
  const streak = streakSummary(byDay, now);
  const totals = periodTotals(byDay, now);
  const heatmap = yearHeatmap(byDay, now);
  // "All" is shown per week over the last year; daily bars would be too thin.
  const unit = period === "all" ? "week" : "day";
  const series =
    period === "all"
      ? weeklySeries(byDay, now, 52)
      : dailySeries(byDay, now, period === "7d" ? 7 : 30);
  const seriesTotal = series.reduce((sum, entry) => sum + entry.count, 0);
  const since = periodStart(period, now);
  const byLabel = completionsByLabel(counted, since);
  const onTime = onTimeRate(counted, since);

  return (
    <div className={COLUMN}>
      <Header
        meta={
          <>
            {statsSince ? (
              <>
                Counting since{" "}
                {new Date(statsSince).toLocaleDateString(APP_LOCALE, {
                  day: "numeric",
                  month: "short",
                })}{" "}
                ·{" "}
                <button
                  type="button"
                  onClick={() => void countAllHistory()}
                  disabled={saving}
                  className="cursor-pointer text-accent hover:underline disabled:cursor-default disabled:opacity-60"
                >
                  Count all history
                </button>
              </>
            ) : (
              DEFAULT_META
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <StreakHero streak={streak} byDay={byDay} todayCount={totals.today} now={now} />
        <div className="grid grid-rows-3 gap-3">
          <StatCard
            label="Best streak"
            value={streak.best}
            unit={streak.best === 1 ? "day" : "days"}
          />
          <StatCard label="This week" value={totals.thisWeek} />
          <StatCard label="This month" value={totals.thisMonth} />
        </div>
      </div>

      <section className="surface-panel p-4">
        <h2 className="mb-3 text-sm font-semibold">
          Last 12 months
          <span className="ml-1.5 text-xs font-normal text-faint">· {heatmap.total} completed</span>
        </h2>
        <YearHeatmap heatmap={heatmap} />
      </section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="surface-panel p-4">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Completed per {unit}</h2>
            <PeriodSelect options={PERIODS} value={period} onChange={setPeriod} />
          </div>
          <p className="mb-3 text-xs text-faint">
            {seriesTotal} completed · {(seriesTotal / series.length).toFixed(1)} per {unit}
            {period === "all" && " · last 12 months"}
          </p>
          <PeriodBarChart
            key={period}
            series={series}
            unit={unit}
            label={`Completed tasks per ${unit}`}
            formatValue={(count) => `${count} ${count === 1 ? "task" : "tasks"}`}
          />
        </section>

        <section className="flex flex-col gap-4 surface-panel p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">By label</h2>
            <span className="text-xs text-faint">{PERIOD_CAPTIONS[period]}</span>
          </div>
          <LabelBreakdown rows={byLabel} labels={labels ?? []} />
          <div className="mt-auto border-t border-line pt-4">
            <OnTimeRate {...onTime} />
          </div>
        </section>
      </div>

      <p className="text-center text-xs text-faint">
        Stats only count completed tasks that are still in the app — reopening or deleting a task
        removes it here.
      </p>
    </div>
  );
}
