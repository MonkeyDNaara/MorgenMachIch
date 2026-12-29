import { describe, expect, it, vi } from "vitest";
import {
  deleteTraining,
  listWorkouts,
  saveTraining,
  startTraining,
  TrainingRequestError,
} from "@/features/training/lib/trainingApi";
import type { NewTraining, Workout } from "@/lib/types/training";

const EXERCISE = "8d0f6c1e-0000-4000-8000-000000000001";

const workout: Workout = {
  id: "8d0f6c1e-0000-4000-8000-0000000000aa",
  date: "2026-12-10",
  title: "Circuit 40/20",
  format: "circuit",
  status: "draft",
  isWarmup: false,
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

const legs: NewTraining = {
  name: "Legs",
  format: "sets",
  workS: null,
  restS: 60,
  rounds: 3,
  exercises: [{ exerciseId: EXERCISE, reps: 12, weightKg: 14 }],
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

  it("starts a training on the given day with the JSON content type", async () => {
    const fetchImpl = vi
      .fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(answer(201, { data: workout }));
    expect(await startTraining("t/1", "2026-12-10", fetchImpl)).toEqual(workout);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/api/v1/trainings/t%2F1/start");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({ date: "2026-12-10" });
  });

  it("deletes with an empty 204 answer", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(deleteTraining("t1", fetchImpl)).resolves.toBeUndefined();
  });

  it("names the field a 422 is about", async () => {
    const issue = { path: "name", message: "Taken" };
    const taken = vi.fn(async () =>
      answer(422, {
        error: { code: "validation", message: "Invalid training", details: { issues: [issue] } },
      }),
    );
    await expect(saveTraining(null, legs, taken)).rejects.toMatchObject({ error: { issue } });
  });

  it("turns the error contract, a network failure and a malformed answer into errors", async () => {
    const refused = vi.fn(async () =>
      answer(422, { error: { code: "validation", message: "Bad sets" } }),
    );
    await expect(startTraining("t1", "2026-12-10", refused)).rejects.toMatchObject({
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
