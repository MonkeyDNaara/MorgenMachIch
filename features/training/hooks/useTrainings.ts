"use client";

import { useCallback, useEffect, useState } from "react";
import type { Exercise, Training } from "@/lib/types/training";
import {
  listExercises,
  listTrainings,
  TrainingRequestError,
  type TrainingApiError,
} from "@/features/training/lib/trainingApi";

export type TrainingsState =
  | { phase: "loading" }
  | { phase: "ready"; trainings: Training[]; exercises: Exercise[] }
  | { phase: "error"; error: TrainingApiError };

const UNKNOWN: TrainingApiError = {
  code: "unknown",
  message: "The request failed. Try again shortly.",
};

/**
 * The owner's trainings and exercises (#572), straight from the server on every visit — no
 * local cache (decision 13 of #506). `reload` is the error state's "Try again".
 */
export function useTrainings(fetchImpl?: typeof fetch) {
  const [state, setState] = useState<TrainingsState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    Promise.all([listTrainings(fetchImpl), listExercises(fetchImpl)]).then(
      ([trainings, exercises]) => {
        if (current) setState({ phase: "ready", trainings, exercises });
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

/** Names by id; an exercise that was deleted since is no longer in the list. */
export function exerciseNames(exercises: Exercise[]): (id: string) => string {
  const names = new Map(exercises.map((exercise) => [exercise.id, exercise.name]));
  return (id) => names.get(id) ?? "Deleted exercise";
}
