// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import SessionView from "@/features/training/components/SessionView";
import type { Exercise, Workout } from "@/lib/types/training";
import type { ToastAction } from "@/components/ui/ToastProvider";

const push = vi.fn();
const notify = vi.fn<(message: string, options?: { action?: ToastAction }) => void>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/ui/ToastProvider", () => ({ useToast: () => ({ notify }) }));

const ID = "8d0f6c1e-0000-4000-8000-0000000000aa";
const SQUAT = "8d0f6c1e-0000-4000-8000-000000000001";
const ROW = "8d0f6c1e-0000-4000-8000-000000000002";

const exercise = (id: string, name: string): Exercise => ({
  id,
  name,
  kind: "strength",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const emptySet = (exerciseId: string, round: number, position: number) => ({
  exerciseId,
  round,
  position,
  reps: null,
  weightKg: position === 0 ? 14 : null,
  durationS: null,
  distanceM: null,
});

function draft(): Workout {
  return {
    id: ID,
    date: "2026-12-10",
    title: "Circuit 40/20",
    format: "circuit",
    status: "draft",
    isWarmup: false,
    workS: 40,
    restS: 20,
    rounds: 2,
    durationMin: null,
    notes: null,
    completedAt: null,
    createdAt: "2026-12-10T08:00:00.000Z",
    updatedAt: "2026-12-10T08:00:00.000Z",
    sets: [1, 2].flatMap((round) => [emptySet(SQUAT, round, 0), emptySet(ROW, round, 1)]),
  };
}

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** An in-memory server for one workout: PATCH stores, complete/reopen flip the status. */
function fakeServer() {
  const server = {
    workout: draft(),
    failSaves: false,
    refuseReopen: false,
    failDiscard: false,
    deleted: false,
    calls: [] as string[],
    fetch: vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url);
      const method = init?.method ?? "GET";
      server.calls.push(`${method} ${path}`);
      if (path === "/api/v1/exercises") {
        return answer(200, {
          data: [exercise(SQUAT, "Goblet squat"), exercise(ROW, "One-arm row")],
        });
      }
      if (path === "/api/v1/workouts") return answer(200, { data: [server.workout] });
      if (path === `/api/v1/workouts/${ID}` && method === "GET") {
        return answer(200, { data: server.workout });
      }
      if (path === `/api/v1/workouts/${ID}` && method === "PATCH") {
        if (server.failSaves) throw new TypeError("Failed to fetch");
        server.workout = { ...server.workout, ...JSON.parse(String(init?.body)) };
        return answer(200, { data: server.workout });
      }
      if (path.endsWith("/complete")) {
        server.workout = {
          ...server.workout,
          ...JSON.parse(String(init?.body ?? "{}")),
          status: "completed",
          completedAt: "2026-12-10T08:30:00.000Z",
        };
        return answer(200, { data: server.workout });
      }
      if (path === `/api/v1/workouts/${ID}?status=draft` && method === "DELETE") {
        if (server.failDiscard) return answer(503, {});
        server.deleted = true;
        return new Response(null, { status: 204 });
      }
      if (path.endsWith("/reopen")) {
        if (server.refuseReopen) {
          return answer(409, { error: { code: "conflict", message: "Another session is open." } });
        }
        server.workout = { ...server.workout, status: "draft", completedAt: null };
        return answer(200, { data: server.workout });
      }
      return answer(404, { error: { code: "not_found", message: "no" } });
    }),
  };
  return server;
}

beforeEach(() => {
  push.mockReset();
  notify.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function openSession(server: ReturnType<typeof fakeServer>) {
  const view = render(<SessionView id={ID} fetchImpl={server.fetch} />);
  await screen.findByRole("heading", { name: "Circuit 40/20" });
  return view;
}

/** By its heading: jsdom has no showModal, and a closed dialog has no accessible name. */
const finishDialog = () =>
  screen
    .getByRole("heading", { name: "Finish training?", hidden: true })
    .closest("dialog") as HTMLDialogElement;

describe("SessionView (#433)", () => {
  it("keeps the reps entered for round 2 after a reload", async () => {
    const server = fakeServer();
    const view = await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Next round" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reps Goblet squat, round 2" }), {
      target: { value: "15" },
    });
    await waitFor(() => expect(screen.getByText("draft saved")).toBeTruthy(), { timeout: 3000 });
    expect(server.workout.sets.find((s) => s.round === 2 && s.position === 0)?.reps).toBe(15);

    view.unmount();
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Next round" }));
    expect(
      (screen.getByRole("textbox", { name: "Reps Goblet squat, round 2" }) as HTMLInputElement)
        .value,
    ).toBe("15");
  });

  it("shows that a change is not saved, keeps the input and saves it on retry", async () => {
    const server = fakeServer();
    server.failSaves = true;
    await openSession(server);
    const reps = screen.getByRole("textbox", {
      name: "Reps One-arm row, round 1",
    }) as HTMLInputElement;
    fireEvent.change(reps, { target: { value: "12" } });
    expect(await screen.findByText("last change not saved", {}, { timeout: 3000 })).toBeTruthy();
    expect(reps.value).toBe("12");

    server.failSaves = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("draft saved")).toBeTruthy());
    expect(server.workout.sets.find((s) => s.round === 1 && s.position === 1)?.reps).toBe(12);
  });

  it("completes only after the finish sheet, with an Undo that makes it a draft again", async () => {
    const server = fakeServer();
    await openSession(server);
    fireEvent.change(screen.getByRole("textbox", { name: "Reps Goblet squat, round 1" }), {
      target: { value: "16" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    const sheet = finishDialog();
    expect(
      within(sheet).getByRole("heading", { name: "Finish training?", hidden: true }),
    ).toBeTruthy();
    fireEvent.change(
      within(sheet).getByRole("textbox", { name: "Notes (optional)", hidden: true }),
      {
        target: { value: "Felt strong" },
      },
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Mark as completed", hidden: true }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.workout).toMatchObject({ status: "completed", notes: "Felt strong" });
    expect(server.workout.durationMin).toBeGreaterThanOrEqual(1);
    expect(server.workout.sets.find((s) => s.round === 1 && s.position === 0)?.reps).toBe(16);

    const [message, options] = notify.mock.calls[0];
    expect(message).toBe("Circuit 40/20 completed");
    await options?.action?.onAction();
    expect(server.workout.status).toBe("draft");
    expect(push).toHaveBeenLastCalledWith(`/training/${ID}`);
  });

  it("says why when the Undo is refused, and stays on the page (#573)", async () => {
    const server = fakeServer();
    server.refuseReopen = true;
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    await notify.mock.calls[0][1]?.action?.onAction();
    expect(notify).toHaveBeenLastCalledWith("Another session is open.");
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("discards after a confirmation and doesn't save the last change any more (#573)", async () => {
    const server = fakeServer();
    const view = await openSession(server);
    fireEvent.change(screen.getByRole("textbox", { name: "Reps Goblet squat, round 1" }), {
      target: { value: "16" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discard session" }));
    expect(server.deleted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Discard", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.deleted).toBe(true);
    view.unmount();
    expect(server.calls.filter((call) => call.startsWith("PATCH"))).toEqual([]);
  });

  it("accepts as many rounds as the server, and hides the rest for EMOM (#573)", async () => {
    const server = fakeServer();
    server.workout = { ...server.workout, rounds: 50 };
    await openSession(server);
    const rounds = screen.getByLabelText("Rounds", { selector: "input" }) as HTMLInputElement;
    expect(rounds.value).toBe("50");
    expect(rounds.getAttribute("aria-invalid")).toBeNull();
    fireEvent.change(rounds, { target: { value: "101" } });
    expect(rounds.getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(rounds);
    expect(notify).toHaveBeenLastCalledWith("Rounds: enter a number from 1 to 100.");
    expect(rounds.value).toBe("50");
    fireEvent.change(rounds, { target: { value: "100" } });
    fireEvent.blur(rounds);
    expect(screen.getByText("Round 1 / 100")).toBeTruthy();
    expect(screen.getByLabelText("Rest seconds")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "emom" } });
    expect(screen.queryByLabelText("Rest seconds")).toBeNull();
  });

  it("typing 12 rounds keeps the reps of round 2, though 12 begins with 1 (#573)", async () => {
    const server = fakeServer();
    server.workout.sets[2].reps = 15; // round 2, squat
    await openSession(server);
    const rounds = screen.getByLabelText("Rounds", { selector: "input" });
    fireEvent.change(rounds, { target: { value: "1" } });
    fireEvent.change(rounds, { target: { value: "12" } });
    expect(screen.getByText("Round 1 / 2")).toBeTruthy();
    fireEvent.keyDown(rounds, { key: "Enter" });
    expect(screen.getByText("Round 1 / 12")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next round" }));
    const reps = screen.getByRole("textbox", { name: "Reps Goblet squat, round 2" });
    expect((reps as HTMLInputElement).value).toBe("15");
  });

  it("a failed discard keeps what was entered and saves it (#573)", async () => {
    const server = fakeServer();
    server.failDiscard = true;
    await openSession(server);
    fireEvent.change(screen.getByRole("textbox", { name: "Reps Goblet squat, round 1" }), {
      target: { value: "16" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discard session" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard", hidden: true }));
    expect(await screen.findByText(/could not be discarded/)).toBeTruthy();
    await waitFor(() => expect(server.workout.sets[0].reps).toBe(16));
    expect(push).not.toHaveBeenCalled();
  });

  it("refuses an exercise that would exceed the server's 500 sets (#573)", async () => {
    const server = fakeServer();
    // 100 rounds × 5 exercises; the picker still offers the row.
    const sets = Array.from({ length: 500 }, (_, i) =>
      emptySet(i % 5 === 0 ? SQUAT : `other-${i % 5}`, Math.floor(i / 5) + 1, i % 5),
    );
    server.workout = { ...server.workout, rounds: 100, sets };
    await openSession(server);
    const input = screen.getByRole("combobox", { name: "Add exercise" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "row" } });
    fireEvent.click(screen.getByRole("option", { name: /One-arm row/ }));
    expect(screen.getByRole("alert").textContent).toMatch(/^Too many sets/);
    // A new one is not even created on the server.
    fireEvent.change(input, { target: { value: "Burpees" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Create “Burpees”" }));
    expect(screen.getByRole("alert").textContent).toMatch(/^Too many sets/);
    expect(server.calls.some((call) => call.includes("ensure"))).toBe(false);
    expect(screen.queryByRole("textbox", { name: "Reps One-arm row, round 1" })).toBeNull();
  });

  /** Only `Date` is faked, so `waitFor` and the autosave keep running. */
  function finishOn(day: Date) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(day);
  }

  it("a draft finished on a later day gets that local day (#559)", async () => {
    // 23:30 local: a UTC day would be off by one east or west of Greenwich.
    finishOn(new Date(2026, 11, 15, 23, 30));
    const server = fakeServer();
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    const date = screen.getByRole("textbox", { name: "Training date", hidden: true });
    expect(date).toHaveProperty("value", "Tue 15 Dec 2026");
    expect(screen.getByText("today")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.workout).toMatchObject({ status: "completed", date: "2026-12-15" });
  });

  it("a training logged afterwards keeps the day picked in the sheet (#559)", async () => {
    finishOn(new Date(2026, 11, 15, 9, 0));
    const server = fakeServer();
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    const date = screen.getByRole("textbox", { name: "Training date", hidden: true });
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: "12.12.2026" } });
    fireEvent.blur(date);
    expect(date).toHaveProperty("value", "Sat 12 Dec 2026");
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.workout).toMatchObject({ status: "completed", date: "2026-12-12" });
  });

  it("doesn't complete while the date can't be read (#559)", async () => {
    finishOn(new Date(2026, 11, 22, 9, 0));
    const server = fakeServer();
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    // jsdom has no showModal, and nothing inside a closed dialog can take the focus.
    finishDialog().setAttribute("open", "");
    const date = screen.getByRole("textbox", { name: "Training date", hidden: true });
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: "32.12." } });
    fireEvent.blur(date);
    const done = screen.getByRole("button", { name: "Mark as completed", hidden: true });
    fireEvent.click(done);
    expect(screen.getByRole("alert", { hidden: true }).textContent).toContain("date");
    expect(date).toHaveProperty("value", "32.12.");
    expect(document.activeElement).toBe(date);
    expect(server.calls.some((call) => call.endsWith("/complete"))).toBe(false);

    fireEvent.change(date, { target: { value: "12.12." } });
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
    fireEvent.blur(date);
    fireEvent.click(done);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.workout).toMatchObject({ status: "completed", date: "2026-12-12" });
  });

  it("an unreadable date is forgotten when the sheet is closed (#559)", async () => {
    finishOn(new Date(2026, 11, 22, 9, 0));
    const server = fakeServer();
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    const date = screen.getByRole("textbox", { name: "Training date", hidden: true });
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: "32.12." } });
    fireEvent.blur(date);
    fireEvent.click(screen.getByRole("button", { name: "Keep training", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.workout.date).toBe("2026-12-22");
  });

  it("offers no day after today (#559)", async () => {
    finishOn(new Date(2026, 11, 22, 9, 0));
    await openSession(fakeServer());
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    const date = screen.getByRole("textbox", { name: "Training date", hidden: true });
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: "tomorrow" } });
    expect(screen.getByText("Pick today or an earlier day.")).toBeTruthy();
  });

  it("Keep training closes the sheet and changes nothing", async () => {
    const server = fakeServer();
    await openSession(server);
    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep training", hidden: true }));
    expect(screen.queryByRole("heading", { name: "Finish training?", hidden: true })).toBeNull();
    expect(server.calls.some((call) => call.endsWith("/complete"))).toBe(false);
    expect(server.workout.status).toBe("draft");
  });

  it("adds an existing exercise from the picker and creates a new one", async () => {
    const server = fakeServer();
    server.workout = { ...draft(), sets: [] };
    const created = exercise("8d0f6c1e-0000-4000-8000-000000000003", "Push-ups");
    const base = server.fetch.getMockImplementation()!;
    server.fetch.mockImplementation(async (url, init) =>
      String(url) === "/api/v1/exercises/ensure"
        ? answer(200, { data: { exercises: [created], created: [created] } })
        : base(url, init),
    );
    await openSession(server);
    const picker = screen.getByRole("combobox", { name: "Add exercise" });
    fireEvent.change(picker, { target: { value: "gob" } });
    fireEvent.keyDown(picker, { key: "Enter" });
    expect(screen.getByRole("textbox", { name: "Reps Goblet squat, round 1" })).toBeTruthy();

    fireEvent.change(picker, { target: { value: "Push-ups" } });
    expect(screen.getByRole("option", { name: "Create “Push-ups”" })).toBeTruthy();
    fireEvent.keyDown(picker, { key: "Enter" });
    expect(await screen.findByRole("textbox", { name: "Reps Push-ups, round 1" })).toBeTruthy();
  });

  it("leaving right after typing still saves the change", async () => {
    const server = fakeServer();
    const view = await openSession(server);
    fireEvent.change(screen.getByRole("textbox", { name: "Reps One-arm row, round 1" }), {
      target: { value: "9" },
    });
    view.unmount();
    await waitFor(() =>
      expect(server.workout.sets.find((s) => s.round === 1 && s.position === 1)?.reps).toBe(9),
    );
  });

  it("the timer follows the exercise and the round and tints the page (#512)", async () => {
    const server = fakeServer();
    const view = await openSession(server);
    const current = () =>
      view.container.querySelector('[aria-current="step"]')?.querySelector(".font-medium")
        ?.textContent;
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    // The countdown (#569) plus one tick: the tap still read the real clock, a few ms ahead.
    act(() => void vi.advanceTimersByTime(5_250));
    expect(current()).toBe("Goblet squat");
    expect(view.container.querySelector(".bg-phase-work")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skip phase" })); // rest
    expect(view.container.querySelector(".bg-phase-rest")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skip phase" })); // row
    expect(current()).toBe("One-arm row");
    fireEvent.click(screen.getByRole("button", { name: "Skip phase" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip phase" })); // round 2
    expect(screen.getByRole("heading", { name: "Round 2 · reps" })).toBeTruthy();
    expect(current()).toBe("Goblet squat");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(view.container.querySelector(".bg-phase-work")).not.toBeNull();
  });

  it("a warm-up has exercises and timer, but no reps or weight fields (#616)", async () => {
    const server = fakeServer();
    server.workout = { ...server.workout, isWarmup: true };
    server.workout.sets[0].reps = 7; // entered before it was marked
    await openSession(server);
    expect(screen.getByText("Warm-up")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Round 1" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Interval timer" })).toBeTruthy();
    expect(screen.getByText("Goblet squat")).toBeTruthy();
    expect(screen.getByText("14 kg")).toBeTruthy(); // the planned weight
    expect(screen.queryByRole("textbox", { name: /^(Reps|Weight) / })).toBeNull();
    expect(screen.queryByText(/^last |first time|last time/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Finish training" }));
    const sheet = within(finishDialog());
    expect(sheet.getByText("duration")).toBeTruthy();
    expect(sheet.queryByText("sets")).toBeNull();
    expect(sheet.queryByText("reps")).toBeNull();
    expect(sheet.queryByRole("table", { hidden: true })).toBeNull();
    expect(sheet.queryByText(/better than last time/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Mark as completed", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(server.workout.status).toBe("completed");
    // What was entered before stays, for when the mark is removed.
    expect(server.workout.sets[0].reps).toBe(7);
  });

  it("shows not found for an unknown training", async () => {
    const server = fakeServer();
    render(<SessionView id="8d0f6c1e-0000-4000-8000-0000000000ff" fetchImpl={server.fetch} />);
    expect(await screen.findByRole("heading", { name: "Training not found" })).toBeTruthy();
  });
});
