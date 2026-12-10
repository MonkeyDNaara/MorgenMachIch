import type { Metadata } from "next";
import { notFound } from "next/navigation";
import TrainingView from "@/features/training/components/TrainingView";
import { isOwner } from "@/server/auth/isOwner";

export const metadata: Metadata = {
  title: "Training",
};

// Owner only (#510): everyone else gets the normal not-found page, decided on the server
// before anything renders — like /learn.
export default async function TrainingPage() {
  if (!(await isOwner())) notFound();
  return <TrainingView />;
}
