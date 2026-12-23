"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Exercise, Workout } from "@/lib/types/training";
import { createAutosave, type Autosave, type SaveStatus } from "@/features/training/lib/autosave";
import { lastValues, toPatch, type LastValues } from "@/features/training/lib/sessionModel";
import {
  completeWorkout,
  discardWorkout,
  ensureExercise,
  getWorkout,
  listExercises,
  listWorkouts,
  reopenWorkout,
  saveWorkout,
  TrainingRequestError,
  type TrainingApiError,
} from "@/features/training/lib/trainingApi";

export type SessionState =
  | { phase: "loading" }
  | { phase: "not-found" }
  | { phase: "error"; error: TrainingApiError }
  | { phase: "ready"; workout: Workout; exercises: Exercise[]; last: LastValues };

const UNKNOWN: TrainingApiError = {
  code: "unknown",
  message: "The request failed. Try again shortly.",
};

const errorOf = (error: unknown) => (error instanceof TrainingRequestError ? error.error : UNKNOWN);

/**
 * One training session (#433): loads the workout, the exercises and the earlier trainings
 * ("last time"), keeps the edits local and saves them with a debounce (no save button).
 * Server-first: a reload reads the saved draft again (decision 13 of #506).
 */
export function useTrainingSession(id: string, fetchImpl?: typeof fetch) {
  const [state, setState] = useState<SessionState>({ phase: "loading" });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [attempt, setAttempt] = useState(0);
  const autosave = useRef<Autosave<Workout> | null>(null);

  useEffect(() => {
    const saver = createAutosave<Workout>({
      save: async (workout) => {
        await saveWorkout(workout.id, toPatch(workout), fetchImpl);
      },
      onStatus: setSaveStatus,
    });
    autosave.current = saver;
    // Hiding the page (app switch, tab close) saves a waiting change at once.
    const onHide = () => saver.saveNow();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      saver.dispose();
    };
  }, [fetchImpl]);

  useEffect(() => {
    let current = true;
    Promise.all([
      getWorkout(id, fetchImpl),
      listExercises(fetchImpl),
      listWorkouts(fetchImpl),
    ]).then(
      ([workout, exercises, workouts]) => {
        if (!current) return;
        setState({ phase: "ready", workout, exercises, last: lastValues(workouts, workout.id) });
      },
      (error: unknown) => {
        if (!current) return;
        if (error instanceof TrainingRequestError && error.status === 404) {
          setState({ phase: "not-found" });
        } else {
          setState({ phase: "error", error: errorOf(error) });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [id, fetchImpl, attempt]);

  /** Applies an edit locally at once and schedules the save. */
  const edit = useCallback((change: (workout: Workout) => Workout) => {
    setState((previous) => {
      if (previous.phase !== "ready") return previous;
      const workout = change(previous.workout);
      autosave.current?.schedule(workout);
      return { ...previous, workout };
    });
  }, []);

  /** The picker's "Create “…”" (or an existing name): returns the exercise to add. */
  const ensure = useCallback(
    async (name: string) => {
      const exercise = await ensureExercise(name, fetchImpl);
      setState((previous) =>
        previous.phase !== "ready" || previous.exercises.some((e) => e.id === exercise.id)
          ? previous
          : { ...previous, exercises: [...previous.exercises, exercise] },
      );
      return exercise;
    },
    [fetchImpl],
  );

  /** Saves what is pending, then marks the workout completed on the local day `date`. */
  const complete = useCallback(
    async (workout: Workout, date: string) => {
      autosave.current?.schedule(workout);
      await autosave.current?.flush();
      const completed = await completeWorkout(workout.id, date, fetchImpl);
      setState((previous) =>
        previous.phase === "ready" ? { ...previous, workout: completed } : previous,
      );
      return completed;
    },
    [fetchImpl],
  );

  const reopen = useCallback(
    (workoutId: string) => reopenWorkout(workoutId, fetchImpl),
    [fetchImpl],
  );

  /** Discards the session with what still waits to be saved; if it fails, that is saved (#573). */
  const discard = useCallback(async () => {
    const saver = autosave.current;
    await saver?.pause();
    try {
      await discardWorkout(id, fetchImpl);
    } catch (error) {
      saver?.resume();
      throw error;
    }
    saver?.drop();
  }, [id, fetchImpl]);

  return {
    state,
    saveStatus,
    edit,
    ensure,
    complete,
    reopen,
    discard,
    retrySave: () => autosave.current?.retry(),
    reload: () => {
      setState({ phase: "loading" });
      setAttempt((n) => n + 1);
    },
  };
}
