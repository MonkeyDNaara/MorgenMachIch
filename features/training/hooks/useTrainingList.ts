"use client";

import { useCallback, useEffect, useState } from "react";
import type { Workout } from "@/lib/types/training";
import {
  listWorkouts,
  TrainingRequestError,
  type TrainingApiError,
} from "@/features/training/lib/trainingApi";

export type TrainingListState =
  | { phase: "loading" }
  | { phase: "ready"; workouts: Workout[] }
  | { phase: "empty" }
  | { phase: "error"; error: TrainingApiError };

const UNKNOWN: TrainingApiError = {
  code: "unknown",
  message: "The request failed. Try again shortly.",
};

/**
 * The owner's workouts for /training (#510), straight from the server on every visit — no
 * local cache (decision 13 of #506). `reload` is the error state's "Try again".
 */
export function useTrainingList(fetchImpl?: typeof fetch) {
  const [state, setState] = useState<TrainingListState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    listWorkouts(fetchImpl).then(
      (workouts) => {
        if (current) setState(workouts.length ? { phase: "ready", workouts } : { phase: "empty" });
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
  }, [fetchImpl, attempt]);

  const reload = useCallback(() => {
    setState({ phase: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { state, reload };
}
