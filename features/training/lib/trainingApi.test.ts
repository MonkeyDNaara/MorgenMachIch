import { describe, expect, it, vi } from "vitest";
import {
  draftFromTemplate,
  listWorkouts,
  repeatWorkout,
  startNewWorkout,
  TrainingRequestError,
} from "@/features/training/lib/trainingApi";
import type { Workout, WorkoutTemplate } from "@/lib/types/training";

const EXERCISE = "8d0f6c1e-0000-4000-8000-000000000001";

const workout: Workout = {
  id: "8d0f6c1e-0000-4000-8000-0000000000aa",
  date: "2026-12-10",
  title: "Circuit 40/20",
  format: "circuit",
  status: "draft",
  workS: 40,
  restS: 20,
  rounds: 3,
  durationMin: null,
  notes: null,
  completedAt: null,
  createdAt: "2026-12-10T08:00:00.000Z",
  updatedAt: "2026-12-10T08:00:00.000Z",
  sets: [],
};

const template: WorkoutTemplate = {
  title: "Circuit 40/20",
  format: "circuit",
  workS: 40,
  restS: 20,
  rounds: 3,
  sourceWorkoutId: "8d0f6c1e-0000-4000-8000-0000000000bb",
  sets: [
    {
      exerciseId: EXERCISE,
      round: 1,
      position: 0,
      reps: null,
      weightKg: 14,
      durationS: null,
      distanceM: null,
      lastReps: 12,
    },
  ],
};

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("training API (#510)", () => {
  it("lists the workouts without caching", async () => {
    const fetchImpl = vi.fn(async () => answer(200, { data: [workout] }));
    expect(await listWorkouts(fetchImpl)).toEqual([workout]);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/workouts",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("starts a new circuit draft for the given day with the JSON content type", async () => {
    const fetchImpl = vi
      .fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(answer(201, { data: workout }));
    await startNewWorkout("2026-12-10", fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/api/v1/workouts");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({
      date: "2026-12-10",
      format: "circuit",
      workS: 40,
      restS: 20,
      rounds: 3,
    });
  });

  it("repeats a workout: reads its template, posts it for today without lastReps", async () => {
    const fetchImpl = vi
      .fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(answer(200, { data: template }))
      .mockResolvedValueOnce(answer(201, { data: workout }));
    expect(await repeatWorkout(template.sourceWorkoutId, "2026-12-10", fetchImpl)).toEqual(workout);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `/api/v1/workouts/${template.sourceWorkoutId}/template`,
    );
    const body = JSON.parse(String(fetchImpl.mock.calls[1][1]?.body));
    expect(body).toEqual(draftFromTemplate(template, "2026-12-10"));
    expect(body.sets[0]).not.toHaveProperty("lastReps");
    expect(body.sets[0]).toMatchObject({ exerciseId: EXERCISE, weightKg: 14, reps: null });
  });

  it("turns the error contract, a network failure and a malformed answer into errors", async () => {
    const refused = vi.fn(async () =>
      answer(422, { error: { code: "validation", message: "Bad sets" } }),
    );
    await expect(startNewWorkout("2026-12-10", refused)).rejects.toMatchObject({
      status: 422,
      error: { code: "validation", message: "Bad sets" },
    });

    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const error = await listWorkouts(offline).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TrainingRequestError);
    expect((error as TrainingRequestError).error.code).toBe("network");

    const drift = vi.fn(async () => answer(200, { data: [{ id: 1 }] }));
    await expect(listWorkouts(drift)).rejects.toMatchObject({ error: { code: "unknown" } });
  });
});
