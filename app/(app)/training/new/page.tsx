import type { Metadata } from "next";
import { notFound } from "next/navigation";
import TrainingEditorView from "@/features/training/components/TrainingEditorView";
import { isOwner } from "@/server/auth/isOwner";

export const metadata: Metadata = {
  title: "New training",
};

// Owner only (#572), decided on the server like /training.
export default async function NewTrainingPage() {
  if (!(await isOwner())) notFound();
  return <TrainingEditorView />;
}
