import type { NewTask, NewTaskSeries } from "@/lib/types";
import type { NewExercise, NewTraining, NewWorkout, WorkoutSet } from "@/lib/types/training";

/**
 * Inputs for the services in tests (#458): a valid task or series with every required
 * field, so a test only names what it is about — `newTask({ labelIds: [work.id] })`.
 */
export function newTask(overrides: Partial<NewTask> = {}): NewTask {
  return {
    title: "Task",
    priority: "none",
    dueDate: null,
    allDay: false,
    labelIds: [],
    subtasks: [],
    seriesId: null,
    ...overrides,
  };
}

/** A daily series starting 2026-10-01 at 08:00 Berlin. */
export function newSeries(overrides: Partial<NewTaskSeries> = {}): NewTaskSeries {
  return {
    title: "Stretch",
    priority: "none",
    labelIds: [],
    subtaskTemplate: [],
    recurrence: { frequency: "daily", interval: 1 },
    startDate: "2026-10-01T06:00:00.000Z",
    allDay: false,
    active: true,
    ...overrides,
  };
}

/** A strength exercise (#432). */
export function newExercise(overrides: Partial<NewExercise> = {}): NewExercise {
  return { name: "Goblet squat", kind: "strength", ...overrides };
}

/** A set of `exerciseId` in round 1, first position, 10 reps without weight (#507). */
export function newSet(exerciseId: string, overrides: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    exerciseId,
    round: 1,
    position: 0,
    reps: 10,
    weightKg: null,
    durationS: null,
    distanceM: null,
    ...overrides,
  };
}

/** A 40/20 circuit draft on 2026-12-10 without sets (#507). */
export function newWorkout(overrides: Partial<NewWorkout> = {}): NewWorkout {
  return {
    date: "2026-12-10",
    title: "Circuit 40/20",
    format: "circuit",
    workS: 40,
    restS: 20,
    rounds: 3,
    durationMin: null,
    notes: null,
    sets: [],
    ...overrides,
  };
}

/** A 40/20 circuit training with 3 rounds and no exercises (#570). */
export function newTraining(overrides: Partial<NewTraining> = {}): NewTraining {
  return {
    name: "Full body",
    format: "circuit",
    workS: 40,
    restS: 20,
    rounds: 3,
    exercises: [],
    ...overrides,
  };
}
