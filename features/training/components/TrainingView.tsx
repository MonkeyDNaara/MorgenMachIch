"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dumbbell, Plus, RefreshCw, Repeat, TriangleAlert } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { useTrainingList } from "@/features/training/hooks/useTrainingList";
import {
  repeatWorkout,
  startNewWorkout,
  TrainingRequestError,
} from "@/features/training/lib/trainingApi";
import {
  formatDay,
  lastCompleted,
  localDay,
  recentSummary,
  repeatSummary,
  workoutTitle,
} from "@/features/training/lib/trainingSummary";
import type { Workout } from "@/lib/types/training";

const COLUMN = "mx-auto w-full max-w-3xl px-6";

/** Where a training is logged: the session view (#433). */
export const sessionHref = (id: string) => `/training/${id}`;

type TrainingViewProps = {
  /** Injected in tests; the page uses the browser's `fetch`. */
  fetchImpl?: typeof fetch;
};

/**
 * /training (#510, owner only; mockup screen 1): start a training — repeat the last completed
 * one or a new one — and the recent list, where a draft reopens its session. Server-first:
 * nothing is cached locally (decision 13 of #506).
 */
export default function TrainingView({ fetchImpl }: TrainingViewProps) {
  const router = useRouter();
  const { state, reload } = useTrainingList(fetchImpl);
  const [starting, setStarting] = useState<"repeat" | "new" | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  async function start(kind: "repeat" | "new", source?: Workout) {
    setStarting(kind);
    setStartError(null);
    try {
      const today = localDay();
      const draft =
        kind === "repeat" && source
          ? await repeatWorkout(source.id, today, fetchImpl)
          : await startNewWorkout(today, fetchImpl);
      router.push(sessionHref(draft.id));
    } catch (error) {
      setStartError(
        error instanceof TrainingRequestError
          ? error.message
          : "The training could not be started. Try again.",
      );
      setStarting(null);
    }
  }

  const workouts = state.phase === "ready" ? state.workouts : [];
  const last = lastCompleted(workouts);

  return (
    <div className="flex flex-col gap-8 pt-8 pb-12">
      <PageHeader
        className={COLUMN}
        eyebrow={formatDay(localDay())}
        title="Training"
        meta="Log a training and repeat the last one in one tap."
      />

      {state.phase === "loading" && (
        <div className={COLUMN} role="status" aria-live="polite">
          <div className="h-28 animate-pulse rounded-box surface-sunken" />
          <span className="sr-only">Loading trainings…</span>
        </div>
      )}

      {state.phase === "error" && (
        <div className={COLUMN}>
          <div role="alert" className="flex flex-col items-start gap-3 surface-panel p-5">
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlert size={18} strokeWidth={1.8} className="text-error" aria-hidden />
              Trainings could not be loaded
            </p>
            <p className="text-sm text-muted">{state.error.message}</p>
            <button type="button" className="btn btn-outline min-h-11 gap-1.5" onClick={reload}>
              <RefreshCw size={16} strokeWidth={1.8} aria-hidden />
              Try again
            </button>
          </div>
        </div>
      )}

      {(state.phase === "ready" || state.phase === "empty") && (
        <section aria-labelledby="training-start" className={COLUMN}>
          <h2 id="training-start" className="mb-3 font-mono text-eyebrow text-subtle uppercase">
            Start
          </h2>
          <div className="flex flex-col gap-3 surface-panel p-5">
            {last && (
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  className="btn btn-primary min-h-11 justify-start gap-2 text-left"
                  disabled={starting !== null}
                  onClick={() => void start("repeat", last)}
                >
                  <Repeat size={18} strokeWidth={1.8} aria-hidden />
                  {starting === "repeat" ? "Starting…" : `Repeat last: ${workoutTitle(last)}`}
                </button>
                <p className="text-sm text-muted">{repeatSummary(last)}</p>
              </div>
            )}
            <button
              type="button"
              className={`btn min-h-11 justify-start gap-2 ${last ? "btn-ghost" : "btn-primary"}`}
              disabled={starting !== null}
              onClick={() => void start("new")}
            >
              <Plus size={18} strokeWidth={1.8} aria-hidden />
              {starting === "new" ? "Starting…" : "New training"}
            </button>
            {startError && (
              <p role="alert" className="text-sm text-error">
                {startError}
              </p>
            )}
          </div>
        </section>
      )}

      {state.phase === "empty" && (
        <div className={COLUMN}>
          <EmptyState icon={Dumbbell} title="No trainings yet." hint="Start your first one." />
        </div>
      )}

      {state.phase === "ready" && (
        <section aria-labelledby="training-recent" className={COLUMN}>
          <h2 id="training-recent" className="mb-3 font-mono text-eyebrow text-subtle uppercase">
            Recent
          </h2>
          <ul className="flex flex-col gap-2">
            {workouts.map((workout) => (
              <li key={workout.id}>
                <RecentRow workout={workout} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** One recent training; a draft is a link back into its session, a completed one is a summary. */
function RecentRow({ workout }: { workout: Workout }) {
  const draft = workout.status === "draft";
  const body = (
    <>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium">{workoutTitle(workout)}</span>
        <span className="text-sm text-muted">{recentSummary(workout)}</span>
      </span>
      <span
        className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-meta uppercase ${
          draft ? "surface-sunken text-subtle" : "bg-success/15 text-success"
        }`}
      >
        {draft ? "draft" : "done"}
      </span>
    </>
  );
  const row = "flex min-h-11 items-center justify-between gap-3 surface-panel px-4 py-3";
  if (!draft) return <div className={row}>{body}</div>;
  return (
    <Link
      href={sessionHref(workout.id)}
      aria-label={`Continue ${workoutTitle(workout)}, draft`}
      className={`${row} outline-none! transition-colors hover:bg-line focus-visible:shadow-focus`}
    >
      {body}
    </Link>
  );
}
