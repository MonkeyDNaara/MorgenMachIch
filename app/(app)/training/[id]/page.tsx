import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SessionView from "@/features/training/components/SessionView";
import { isOwner } from "@/server/auth/isOwner";

export const metadata: Metadata = {
  title: "Training session",
};

type SessionPageProps = { params: Promise<{ id: string }> };

// Owner only (#433), decided on the server like /training; the client loads the workout.
export default async function SessionPage({ params }: SessionPageProps) {
  if (!(await isOwner())) notFound();
  const { id } = await params;
  return <SessionView id={id} />;
}
