"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Play } from "lucide-react";
import DiscardSessionDialog from "@/features/training/components/DiscardSessionDialog";
import TrainingSessions from "@/features/training/components/TrainingSessions";
import {
  discardWorkout,
  startTraining,
  TrainingRequestError,
} from "@/features/training/lib/trainingApi";
import { localDay, trainingSummary } from "@/features/training/lib/trainingSummary";
import type { Training } from "@/lib/types/training";

/** Where a session is logged: the session view (#433). */
const sessionHref = (id: string) => `/training/${id}`;

type TrainingCardProps = {
  training: Training;
  nameOf: (exerciseId: string) => string;
  fetchImpl?: typeof fetch;
};

/** One training of the list (#572): Start, or Continue and Discard (#573), edit, and its last sessions. */
export default function TrainingCard({ training, nameOf, fetchImpl }: TrainingCardProps) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, name } = training;
  const [openWorkoutId, setOpenWorkoutId] = useState(training.openWorkoutId);
  const [discarding, setDiscarding] = useState(false);
  const startRef = useRef<HTMLButtonElement>(null);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const workout = await startTraining(id, localDay(), fetchImpl);
      router.push(sessionHref(workout.id));
    } catch (cause) {
      setError(
        cause instanceof TrainingRequestError
          ? cause.message
          : "The training could not be started. Try again.",
      );
      setStarting(false);
    }
  }

  async function discard(workoutId: string) {
    await discardWorkout(workoutId, fetchImpl);
    // Discard and its dialog are gone after this render: the focus goes on to Start.
    flushSync(() => {
      setDiscarding(false);
      setOpenWorkoutId(null);
    });
    startRef.current?.focus();
  }

  return (
    <article
      aria-labelledby={`training-${id}`}
      className={`flex flex-col gap-3 surface-panel p-4 ${openWorkoutId ? "border-accent/55" : ""}`}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={`training-${id}`} className="font-medium break-words">
            {name}
          </h2>
          <p className="text-sm text-muted">{trainingSummary(training)}</p>
          {training.isWarmup && (
            <p className="mt-1 self-start rounded-full bg-line-strong px-2 py-0.5 text-xs font-medium text-muted">
              Warm-up
            </p>
          )}
          {openWorkoutId && <p className="text-sm text-accent">Started, not finished yet</p>}
        </div>
        <Link
          href={`/training/edit/${id}`}
          aria-label={`Edit ${name}`}
          className="btn btn-ghost btn-square min-h-11 min-w-11"
        >
          <Pencil size={18} strokeWidth={1.8} aria-hidden />
        </Link>
      </div>
      {openWorkoutId ? (
        <div className="flex gap-2">
          <Link
            href={sessionHref(openWorkoutId)}
            aria-label={`Continue ${name}`}
            className="btn btn-primary min-h-11 flex-1 gap-2"
          >
            <Play size={18} strokeWidth={1.8} aria-hidden />
            Continue
          </Link>
          <button
            type="button"
            aria-label={`Discard the open session of ${name}`}
            className="btn btn-outline min-h-11"
            onClick={() => setDiscarding(true)}
          >
            Discard
          </button>
          <DiscardSessionDialog
            open={discarding}
            name={name}
            onDiscard={() => discard(openWorkoutId)}
            onClose={() => setDiscarding(false)}
          />
        </div>
      ) : (
        <button
          ref={startRef}
          type="button"
          aria-label={`Start ${name}`}
          className="btn btn-primary min-h-11 gap-2"
          disabled={starting}
          onClick={() => void start()}
        >
          <Play size={18} strokeWidth={1.8} aria-hidden />
          {starting ? "Starting…" : "Start"}
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <TrainingSessions training={training} nameOf={nameOf} fetchImpl={fetchImpl} />
    </article>
  );
}
