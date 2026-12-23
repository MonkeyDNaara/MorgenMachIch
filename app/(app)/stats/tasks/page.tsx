import type { Metadata } from "next";
import StatsView from "@/features/stats/components/StatsView";

export const metadata: Metadata = {
  title: "Stats / Tasks",
};

export default function TaskStatsPage() {
  return <StatsView />;
}
