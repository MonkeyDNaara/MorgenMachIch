"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import TrainingEditor from "@/features/training/components/TrainingEditor";
import { TrainingsError, TrainingsLoading } from "@/features/training/components/TrainingsStatus";
import { useTrainings } from "@/features/training/hooks/useTrainings";

type TrainingEditorViewProps = {
  /** The training to edit; without it a new one is created. */
  id?: string;
  /** Injected in tests; the page uses the browser's `fetch`. */
  fetchImpl?: typeof fetch;
};

/** /training/new and /training/edit/[id] (#572, owner only): loads what the form needs. */
export default function TrainingEditorView({ id, fetchImpl }: TrainingEditorViewProps) {
  const { state, reload } = useTrainings(fetchImpl);
  const training =
    state.phase === "ready" ? state.trainings.find((entry) => entry.id === id) : undefined;
  const missing = state.phase === "ready" && id !== undefined && !training;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-6 pb-12 sm:px-6">
      <Link
        href="/training"
        className="flex min-h-11 items-center gap-1.5 self-start text-sm text-subtle outline-none! hover:text-base-content focus-visible:shadow-focus"
      >
        <ArrowLeft size={16} strokeWidth={1.8} aria-hidden />
        Training
      </Link>
      <h1 className="text-title">
        {missing ? "Training not found" : id ? "Edit training" : "New training"}
      </h1>
      {missing && <p className="text-sm text-muted">It may have been deleted.</p>}
      {state.phase === "loading" && <TrainingsLoading />}
      {state.phase === "error" && <TrainingsError message={state.error.message} onRetry={reload} />}
      {state.phase === "ready" && !missing && (
        <TrainingEditor training={training} exercises={state.exercises} fetchImpl={fetchImpl} />
      )}
    </div>
  );
}
