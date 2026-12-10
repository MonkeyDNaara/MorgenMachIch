// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TrainingView from "@/features/training/components/TrainingView";
import type { Workout, WorkoutTemplate } from "@/lib/types/training";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  push.mockReset();
});

const EXERCISES = ["a", "b", "c", "d", "e", "f"].map(
  (c) => `8d0f6c1e-0000-4000-8000-00000000000${c}`,
);

function workout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "8d0f6c1e-0000-4000-8000-0000000000aa",
    date: "2026-12-08",
    title: "Circuit 40/20",
    format: "circuit",
    status: "completed",
    workS: 40,
    restS: 20,
    rounds: 3,
    durationMin: 29,
    notes: null,
    completedAt: "2026-12-08T18:30:00.000Z",
    createdAt: "2026-12-08T18:00:00.000Z",
    updatedAt: "2026-12-08T18:30:00.000Z",
    sets: [1, 2, 3].flatMap((round) =>
      EXERCISES.map((exerciseId, position) => ({
        exerciseId,
        round,
        position,
        reps: 12,
        weightKg: position === 0 ? 14 : null,
        durationS: null,
        distanceM: null,
      })),
    ),
    ...overrides,
  };
}

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fake API: `GET /api/v1/workouts` answers `list`, the rest by route. */
function fakeApi(list: Workout[] | "fail") {
  const created = workout({
    id: "8d0f6c1e-0000-4000-8000-0000000000cc",
    status: "draft",
    completedAt: null,
    date: "2026-12-10",
  });
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path === "/api/v1/workouts" && init?.method === "GET") {
      return list === "fail"
        ? answer(503, { error: { code: "unavailable", message: "Try later." } })
        : answer(200, { data: list });
    }
    if (path.endsWith("/template")) {
      const source = workout();
      const template: WorkoutTemplate = {
        title: source.title,
        format: source.format,
        workS: source.workS,
        restS: source.restS,
        rounds: source.rounds,
        sourceWorkoutId: source.id,
        sets: source.sets.map((set) => ({ ...set, reps: null, lastReps: set.reps })),
      };
      return answer(200, { data: template });
    }
    return answer(201, {
      data: { ...created, sets: init?.body ? (JSON.parse(String(init.body)).sets ?? []) : [] },
    });
  });
}

describe("TrainingView (#510)", () => {
  it("offers to repeat the last completed training and opens the new draft", async () => {
    const fetchImpl = fakeApi([workout()]);
    render(<TrainingView fetchImpl={fetchImpl} />);
    const repeat = await screen.findByRole("button", { name: "Repeat last: Circuit 40/20" });
    expect(
      screen.getByText("Tue 08 Dec · 6 exercises · 3 rounds · 40 s work / 20 s rest"),
    ).toBeTruthy();

    fireEvent.click(repeat);
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/training/8d0f6c1e-0000-4000-8000-0000000000cc"),
    );
    const post = fetchImpl.mock.calls.find(([, init]) => init?.method === "POST");
    const body = JSON.parse(String(post?.[1]?.body));
    expect(body).toMatchObject({ format: "circuit", workS: 40, restS: 20, rounds: 3 });
    expect(new Set(body.sets.map((s: { exerciseId: string }) => s.exerciseId)).size).toBe(6);
    expect(body.sets[0]).toMatchObject({ weightKg: 14, reps: null });
  });

  it("shows only New training and the empty text without trainings", async () => {
    render(<TrainingView fetchImpl={fakeApi([])} />);
    expect(await screen.findByText("No trainings yet.")).toBeTruthy();
    expect(screen.getByText("Start your first one.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New training" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Repeat last/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Recent" })).toBeNull();
  });

  it("lists recent trainings with status chips; a draft links back into its session", async () => {
    const draft = workout({
      id: "8d0f6c1e-0000-4000-8000-0000000000dd",
      title: "Mobility flow",
      format: "flow",
      status: "draft",
      completedAt: null,
      date: "2026-11-30",
    });
    render(<TrainingView fetchImpl={fakeApi([workout(), draft])} />);
    expect(await screen.findByText("Tue 08 Dec · 29 min · 18 sets")).toBeTruthy();
    expect(screen.getByText("done")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Continue Mobility flow, draft" });
    expect(link.getAttribute("href")).toBe("/training/8d0f6c1e-0000-4000-8000-0000000000dd");
    expect(screen.getByText("Draft · started Mon 30 Nov")).toBeTruthy();
  });

  it("New training starts a draft for today and opens it", async () => {
    const fetchImpl = fakeApi([]);
    render(<TrainingView fetchImpl={fetchImpl} />);
    fireEvent.click(await screen.findByRole("button", { name: "New training" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const post = fetchImpl.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body)).format).toBe("circuit");
  });

  it("shows the error with a retry when loading fails", async () => {
    render(<TrainingView fetchImpl={fakeApi("fail")} />);
    expect(await screen.findByText("Trainings could not be loaded")).toBeTruthy();
    expect(screen.getByText("Try later.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
