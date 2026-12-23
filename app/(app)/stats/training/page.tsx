import type { Metadata } from "next";
import { notFound } from "next/navigation";
import TrainingStatsView from "@/features/stats/components/TrainingStatsView";
import { isOwner } from "@/server/auth/isOwner";

export const metadata: Metadata = {
  title: "Stats / Training",
};

// Owner only (#574), decided on the server before anything renders — like /training.
export default async function TrainingStatsPage() {
  if (!(await isOwner())) notFound();
  return <TrainingStatsView />;
}
