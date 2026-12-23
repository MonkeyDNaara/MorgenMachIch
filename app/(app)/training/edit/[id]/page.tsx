import type { Metadata } from "next";
import { notFound } from "next/navigation";
import TrainingEditorView from "@/features/training/components/TrainingEditorView";
import { isOwner } from "@/server/auth/isOwner";

export const metadata: Metadata = {
  title: "Edit training",
};

type EditTrainingPageProps = { params: Promise<{ id: string }> };

// Owner only (#572), decided on the server like /training; the client loads the training.
export default async function EditTrainingPage({ params }: EditTrainingPageProps) {
  if (!(await isOwner())) notFound();
  const { id } = await params;
  return <TrainingEditorView id={id} />;
}
