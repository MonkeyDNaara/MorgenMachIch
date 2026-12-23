"use client";

import { useSettings, useTasks } from "@/hooks/useServerData";
import { firstLoadError } from "@/lib/api/queries";
import PageHeader from "@/components/ui/PageHeader";
import LoadError from "@/components/ui/LoadError";
import LearnTodayRow from "@/features/dashboard/components/LearnTodayRow";
import DashboardBand from "@/features/dashboard/components/DashboardBand";
import ImportantCard from "@/features/dashboard/components/ImportantCard";
import YesterdayCard from "@/features/dashboard/components/YesterdayCard";
import TrainingProgressCard from "@/features/dashboard/components/TrainingProgressCard";
import ThisWeekCard from "@/features/dashboard/components/ThisWeekCard";
import { importantItems } from "@/features/dashboard/lib/importantItems";
import { yesterdayReview } from "@/features/dashboard/lib/yesterdayReview";
import { weekSummary } from "@/features/dashboard/lib/weekSummary";

/**
 * /dashboard (#465, epic #419): the first page of the app — the briefing band
 * (Important, Yesterday, This week) and nothing else; today's tasks live on
 * /today. Training (#434) and the Learn cards (#468, #480) are full-width rows through the band's
 * `wide` slot, only for the owner. Tasks and settings come from the server (#551); the cards
 * show their loading state until both are there, and a failed load replaces the band.
 */
type DashboardViewProps = {
  /** Show the Learn cards (New / Review). Decided on the server (`isLearningOwner()`), never here. */
  showLearn?: boolean;
  /** Show the Training card. Decided on the server (`isOwner()`), never here. */
  showTraining?: boolean;
};

export default function DashboardView({
  showLearn = false,
  showTraining = false,
}: DashboardViewProps) {
  const tasksQuery = useTasks();
  const settingsQuery = useSettings();
  const tasks = tasksQuery.data;
  const settings = settingsQuery.data;
  // Only a failed first load replaces the band; later failures keep the last data.
  const failed = firstLoadError(tasksQuery, settingsQuery);
  const now = new Date();
  const important = tasks ? importantItems(tasks, now) : undefined;
  const yesterday = tasks ? yesterdayReview(tasks, now) : undefined;
  // The stats start date (#226) applies here too, so the numbers match /stats.
  const week = tasks && settings ? weekSummary(tasks, now, settings.statsSince ?? null) : undefined;

  return (
    <div className="flex flex-col">
      <PageHeader className="mx-auto w-full max-w-5xl px-6 pt-8" title="Dashboard" />
      {failed ? (
        <LoadError message={failed.message} onRetry={failed.retry} />
      ) : (
        <DashboardBand
          important={<ImportantCard items={important} />}
          widgets={[
            { id: "yesterday", node: <YesterdayCard review={yesterday} /> },
            { id: "this-week", node: <ThisWeekCard summary={week} /> },
          ]}
          wide={[
            ...(showTraining ? [{ id: "training", node: <TrainingProgressCard /> }] : []),
            ...(showLearn ? [{ id: "learn", node: <LearnTodayRow /> }] : []),
          ]}
        />
      )}
    </div>
  );
}
