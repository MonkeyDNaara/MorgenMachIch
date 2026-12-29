"use client";

import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { formatWeight } from "@/features/training/lib/numberInput";
import { listTrainingWorkouts } from "@/features/training/lib/trainingApi";
import { formatDay, sessionExercises } from "@/features/training/lib/trainingSummary";
import type { Training, Workout } from "@/lib/types/training";

type TrainingSessionsProps = {
  training: Training;
  nameOf: (exerciseId: string) => string;
  fetchImpl?: typeof fetch;
};

type Sessions = Workout[] | "loading" | "error";

const chevron = (open: boolean) =>
  `shrink-0 motion-safe:transition-transform ${open ? "rotate-90" : ""}`;

/** The last 10 completed sessions of a training (#572), read when it is opened first. */
export default function TrainingSessions({ training, nameOf, fetchImpl }: TrainingSessionsProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<Sessions | null>(null);

  function load() {
    setSessions("loading");
    listTrainingWorkouts(training.id, fetchImpl).then(setSessions, () => setSessions("error"));
  }

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Last sessions of ${training.name}`}
        className="btn btn-ghost btn-sm min-h-11 gap-1.5 px-1 font-normal text-muted"
        onClick={() => {
          setOpen(!open);
          if (!open && sessions === null) load();
        }}
      >
        <ChevronRight size={16} aria-hidden className={chevron(open)} />
        Last sessions
      </button>
      <div id={listId} hidden={!open}>
        {sessions === "loading" && (
          <p role="status" className="py-2 text-sm text-muted">
            Loading sessions…
          </p>
        )}
        {sessions === "error" && (
          <div role="alert" className="flex items-center gap-2 text-sm text-error">
            The sessions could not be loaded.
            <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={load}>
              Try again
            </button>
          </div>
        )}
        {Array.isArray(sessions) && sessions.length === 0 && (
          <p className="border-t border-line pt-3 text-sm text-muted">
            No finished session yet. It appears here when you finish one.
          </p>
        )}
        {Array.isArray(sessions) && sessions.length > 0 && (
          <ul>
            {sessions.map((session, index) => (
              <SessionRow
                key={session.id}
                session={session}
                nameOf={nameOf}
                initiallyOpen={index === 0}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

type SessionRowProps = {
  session: Workout;
  nameOf: (exerciseId: string) => string;
  initiallyOpen: boolean;
};

/** Day and duration; opened, the weight per exercise and, unless a warm-up, the reps per round. */
function SessionRow({ session, nameOf, initiallyOpen }: SessionRowProps) {
  const detailsId = useId();
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <li className="border-t border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-field px-1 text-left text-sm outline-none! focus-visible:shadow-focus"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight size={14} aria-hidden className={`text-subtle ${chevron(open)}`} />
        <span className="flex-1 font-medium">{formatDay(session.date)}</span>
        {session.durationMin !== null && (
          <span className="text-muted tabular-nums">{session.durationMin} min</span>
        )}
      </button>
      <div id={detailsId} hidden={!open} className="px-1 pb-3">
        <table className="w-full text-sm">
          <thead className="sr-only">
            <tr>
              <th scope="col">Exercise</th>
              {!session.isWarmup && <th scope="col">Reps per round</th>}
              <th scope="col">Weight</th>
            </tr>
          </thead>
          <tbody>
            {sessionExercises(session).map(({ exerciseId, reps, weightKg }, position) => (
              <tr key={position} className="align-top">
                <th scope="row" className="py-0.5 pr-3 text-left font-normal break-words">
                  {nameOf(exerciseId)}
                </th>
                {!session.isWarmup && (
                  <td className="py-0.5 text-right text-muted tabular-nums">
                    {reps.map((n) => n ?? "–").join(" · ")}
                  </td>
                )}
                <td className="py-0.5 pl-3 text-right whitespace-nowrap text-muted tabular-nums">
                  {weightKg === null ? "–" : `${formatWeight(weightKg)} kg`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </li>
  );
}
