"use client";

import Link from "next/link";
import { Dumbbell, Plus } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import TrainingCard from "@/features/training/components/TrainingCard";
import { TrainingsError, TrainingsLoading } from "@/features/training/components/TrainingsStatus";
import { exerciseNames, useTrainings } from "@/features/training/hooks/useTrainings";
import { formatDay, localDay } from "@/features/training/lib/trainingSummary";

const COLUMN = "mx-auto w-full max-w-3xl px-6";

type TrainingViewProps = {
  /** Injected in tests; the page uses the browser's `fetch`. */
  fetchImpl?: typeof fetch;
};

/**
 * /training (#572, owner only): the owner's own trainings — start or continue one, look at its
 * last sessions, edit it or create a new one. Server-first: nothing is cached locally
 * (decision 13 of #506).
 */
export default function TrainingView({ fetchImpl }: TrainingViewProps) {
  const { state, reload } = useTrainings(fetchImpl);
  const empty = state.phase === "ready" && state.trainings.length === 0;

  return (
    <div className="flex flex-col gap-8 pt-8 pb-12">
      <PageHeader className={COLUMN} eyebrow={formatDay(localDay())} title="Training" />
      <div className={`${COLUMN} flex flex-col gap-4`}>
        {state.phase === "loading" && <TrainingsLoading />}
        {state.phase === "error" && (
          <TrainingsError message={state.error.message} onRetry={reload} />
        )}
        {empty && (
          <EmptyState
            icon={Dumbbell}
            title="No trainings yet."
            hint="Create your first one, then start it from here."
          />
        )}
        {state.phase === "ready" && !empty && (
          <ul className="flex flex-col gap-4">
            {state.trainings.map((training) => (
              <li key={training.id}>
                <TrainingCard
                  training={training}
                  nameOf={exerciseNames(state.exercises)}
                  fetchImpl={fetchImpl}
                />
              </li>
            ))}
          </ul>
        )}
        {state.phase === "ready" && (
          <Link
            href="/training/new"
            className={`btn min-h-11 gap-2 ${empty ? "btn-primary" : "btn-outline"}`}
          >
            <Plus size={18} strokeWidth={1.8} aria-hidden />
            New training
          </Link>
        )}
      </div>
    </div>
  );
}
