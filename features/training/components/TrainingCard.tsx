"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Play } from "lucide-react";
import TrainingSessions from "@/features/training/components/TrainingSessions";
import { startTraining, TrainingRequestError } from "@/features/training/lib/trainingApi";
import { localDay, trainingSummary } from "@/features/training/lib/trainingSummary";
import type { Training } from "@/lib/types/training";

/** Where a session is logged: the session view (#433). */
const sessionHref = (id: string) => `/training/${id}`;

type TrainingCardProps = {
  training: Training;
  nameOf: (exerciseId: string) => string;
  fetchImpl?: typeof fetch;
};

/** One training of the list (#572): Start or Continue, edit, and its last sessions. */
export default function TrainingCard({ training, nameOf, fetchImpl }: TrainingCardProps) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, name, openWorkoutId } = training;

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
        <Link
          href={sessionHref(openWorkoutId)}
          aria-label={`Continue ${name}`}
          className="btn btn-primary min-h-11 gap-2"
        >
          <Play size={18} strokeWidth={1.8} aria-hidden />
          Continue
        </Link>
      ) : (
        <button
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
