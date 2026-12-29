import { describe, expect, it } from "vitest";
import { NewTrainingSchema } from "@/lib/types/training";
import {
  draftProblem,
  draftOf,
  newDraft,
  toTraining,
  withExercise,
  withMoved,
  type TrainingDraft,
} from "@/features/training/lib/trainingDraft";
import { training } from "@/features/training/test/fakeApi";

const draftWith = (...ids: string[]): TrainingDraft =>
  ids.reduce(withExercise, { ...newDraft(), name: "Legs" });
const order = (draft: TrainingDraft) => draft.exercises.map((e) => e.exerciseId).join("");

describe("training draft (#572)", () => {
  it("moves a row up, down and to the ends", () => {
    const draft = draftWith("a", "b", "c");
    expect(order(withMoved(draft, 0, 2))).toBe("bca");
    expect(order(withMoved(draft, 2, 0))).toBe("cab");
    expect(order(withMoved(draft, 1, 0))).toBe("bac");
    expect(order(draft)).toBe("abc");
  });

  it("ignores a move out of range or onto itself", () => {
    const draft = draftWith("a", "b");
    for (const [from, to] of [
      [0, -1],
      [1, 2],
      [-1, 0],
      [1, 1],
    ]) {
      expect(withMoved(draft, from, to)).toBe(draft);
    }
  });

  it("says what is missing", () => {
    expect(draftProblem({ ...draftWith("a"), name: "  " })?.field).toBe("name");
    expect(draftProblem(draftWith())?.field).toBe("exercises");
    expect(draftProblem({ ...draftWith(..."abcdef"), rounds: 100 })?.field).toBe("exercises");
    expect(draftProblem(draftWith("a"))).toBeNull();
  });

  it("sends a valid body without the row keys", () => {
    const body = toTraining({ ...draftWith("a"), name: " Legs " });
    expect(body.name).toBe("Legs");
    expect(body.exercises).toEqual([{ exerciseId: "a", reps: null, weightKg: null }]);
    expect(NewTrainingSchema.safeParse(body).success).toBe(true);
  });

  it("keeps the warm-up mark of a training; a new one is none (#616)", () => {
    expect(newDraft().isWarmup).toBe(false);
    expect(toTraining(draftOf(training({ isWarmup: true }))).isWarmup).toBe(true);
    expect(toTraining(draftOf(training())).isWarmup).toBe(false);
  });

  it("sends no rest for EMOM, which has none (#573)", () => {
    const draft = draftWith("a");
    expect(toTraining(draft).restS).toBe(20);
    expect(toTraining({ ...draft, format: "emom" }).restS).toBeNull();
  });
});
