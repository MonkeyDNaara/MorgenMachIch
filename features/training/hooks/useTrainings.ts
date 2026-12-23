"use client";

import { useCallback, useEffect, useState } from "react";
import type { Exercise } from "@/lib/types/training";
import {
  listExercises,
  listFinishedWorkouts,
  listTrainings,
  TrainingRequestError,
  type TrainingApiError,
} from "@/features/training/lib/trainingApi";

export type LoadState<T> =
  { phase: "loading" } | ({ phase: "ready" } & T) | { phase: "error"; error: TrainingApiError };

const UNKNOWN: TrainingApiError = {
  code: "unknown",
  message: "The request failed. Try again shortly.",
};

/**
 * Loads straight from the server on every visit — no local cache (decision 13 of #506).
 * `load` must be stable (a module function); `reload` is the error state's "Try again".
 */
function useLoad<T extends object>(
  load: (fetchImpl?: typeof fetch) => Promise<T>,
  fetchImpl?: typeof fetch,
) {
  const [state, setState] = useState<LoadState<T>>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load(fetchImpl).then(
      (data) => {
        if (current) setState({ phase: "ready", ...data });
      },
      (error: unknown) => {
        if (!current) return;
        setState({
          phase: "error",
          error: error instanceof TrainingRequestError ? error.error : UNKNOWN,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [load, fetchImpl, attempt]);

  const reload = useCallback(() => {
    setState({ phase: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { state, reload };
}

async function loadTrainings(fetchImpl?: typeof fetch) {
  const [trainings, exercises] = await Promise.all([
    listTrainings(fetchImpl),
    listExercises(fetchImpl),
  ]);
  return { trainings, exercises };
}

/** The owner's trainings and exercises (#572). */
export function useTrainings(fetchImpl?: typeof fetch) {
  return useLoad(loadTrainings, fetchImpl);
}

async function loadHistory(fetchImpl?: typeof fetch) {
  const [workouts, exercises] = await Promise.all([
    listFinishedWorkouts(fetchImpl),
    listExercises(fetchImpl),
  ]);
  return { workouts, exercises };
}

/** Every finished session and the exercises, for the training stats (#574). */
export function useTrainingHistory(fetchImpl?: typeof fetch) {
  return useLoad(loadHistory, fetchImpl);
}

async function loadOverview(fetchImpl?: typeof fetch) {
  const [trainings, history] = await Promise.all([
    listTrainings(fetchImpl),
    loadHistory(fetchImpl),
  ]);
  return { trainings, ...history };
}

/** The trainings with their open sessions plus the history, for the dashboard card (#434). */
export function useTrainingOverview(fetchImpl?: typeof fetch) {
  return useLoad(loadOverview, fetchImpl);
}

/** Names by id; an exercise that was deleted since is no longer in the list. */
export function exerciseNames(exercises: Exercise[]): (id: string) => string {
  const names = new Map(exercises.map((exercise) => [exercise.id, exercise.name]));
  return (id) => names.get(id) ?? "Deleted exercise";
}
