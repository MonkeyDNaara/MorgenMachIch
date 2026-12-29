// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TrainingView from "@/features/training/components/TrainingView";
import { localDay } from "@/features/training/lib/trainingSummary";
import { answer, fakeApi, SQUAT, session, training } from "@/features/training/test/fakeApi";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

beforeEach(() => push.mockReset());
afterEach(cleanup);

const card = async (name: string) => within(await screen.findByRole("article", { name }));

describe("TrainingView (#572)", () => {
  it("lists the trainings with their settings, edit and Start", async () => {
    render(<TrainingView fetchImpl={fakeApi({ trainings: [training()] })} />);
    const legs = await card("Legs");
    expect(legs.getByText("2 exercises · 3 rounds · 40 s work / 20 s rest")).toBeTruthy();
    expect(legs.getByRole("button", { name: "Start Legs" })).toBeTruthy();
    expect(legs.getByRole("link", { name: "Edit Legs" }).getAttribute("href")).toBe(
      "/training/edit/t1",
    );
    expect(screen.getByRole("link", { name: "New training" }).getAttribute("href")).toBe(
      "/training/new",
    );
    expect(screen.queryByText(/Repeat last|template/i)).toBeNull();
  });

  it("labels only a warm-up (#616)", async () => {
    const trainings = [training({ isWarmup: true }), training({ id: "t2", name: "Push" })];
    render(<TrainingView fetchImpl={fakeApi({ trainings })} />);
    expect((await card("Legs")).getByText("Warm-up")).toBeTruthy();
    expect((await card("Push")).queryByText("Warm-up")).toBeNull();
  });

  it("starts a session on the local day and opens it", async () => {
    const api = fakeApi({ trainings: [training()] });
    render(<TrainingView fetchImpl={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start Legs" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training/w-new"));
    const [url, init] = api.mock.calls.find(([, i]) => i?.method === "POST") ?? [];
    expect(url).toBe("/api/v1/trainings/t1/start");
    expect(JSON.parse(String(init?.body))).toEqual({ date: localDay() });
  });

  it("shows Continue for an open session and links into it", async () => {
    render(
      <TrainingView fetchImpl={fakeApi({ trainings: [training({ openWorkoutId: "w9" })] })} />,
    );
    const link = await screen.findByRole("link", { name: "Continue Legs" });
    expect(link.getAttribute("href")).toBe("/training/w9");
    expect(screen.queryByRole("button", { name: "Start Legs" })).toBeNull();
  });

  it("says when starting failed and can be tried again", async () => {
    const api = fakeApi({
      trainings: [training()],
      "POST /api/v1/trainings/t1/start": () =>
        answer(503, { error: { code: "unavailable", message: "Try later." } }),
    });
    render(<TrainingView fetchImpl={api} />);
    const button = await screen.findByRole("button", { name: "Start Legs" });
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe("Try later.");
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the empty state with New training", async () => {
    render(<TrainingView fetchImpl={fakeApi({})} />);
    expect(await screen.findByText("No trainings yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "New training" })).toBeTruthy();
  });

  it("shows the error with a retry that loads again", async () => {
    let calls = 0;
    const api = fakeApi({
      "GET /api/v1/trainings": () =>
        ++calls === 1
          ? answer(503, { error: { code: "unavailable", message: "Try later." } })
          : answer(200, { data: [training()] }),
    });
    render(<TrainingView fetchImpl={api} />);
    expect(await screen.findByText("Try later.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("article", { name: "Legs" })).toBeTruthy();
  });
});

describe("discard the open session (#573)", () => {
  async function openDialog(routes: Parameters<typeof fakeApi>[0] = {}) {
    const api = fakeApi({ trainings: [training({ openWorkoutId: "w9" })], ...routes });
    render(<TrainingView fetchImpl={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Discard the open session/ }));
    // jsdom has no showModal, so the dialog's content counts as hidden.
    const dialog = within(screen.getByRole("dialog", { hidden: true }));
    const press = (name: string) =>
      act(async () => void fireEvent.click(dialog.getByRole("button", { name, hidden: true })));
    const deleted = () => api.mock.calls.filter(([, init]) => init?.method === "DELETE").length;
    return { dialog, press, deleted };
  }

  it("asks first, then shows Start again with the focus on it", async () => {
    const { press, deleted } = await openDialog();
    expect(deleted()).toBe(0);
    await press("Discard");
    expect(deleted()).toBe(1);
    const start = screen.getByRole("button", { name: "Start Legs" });
    expect(document.activeElement).toBe(start);
    expect(screen.queryByText(/not finished yet/)).toBeNull();
  });

  it("Cancel keeps the session", async () => {
    const { press, deleted } = await openDialog();
    await press("Cancel");
    expect(deleted()).toBe(0);
    expect(screen.getByRole("link", { name: "Continue Legs" })).toBeTruthy();
  });

  it("says when the server kept a session that was finished on another device", async () => {
    const message = "This session is already finished, so it stays.";
    const { dialog, press } = await openDialog({
      "DELETE /api/v1/workouts/w9?status=draft": () =>
        answer(409, { error: { code: "conflict", message } }),
    });
    await press("Discard");
    expect(dialog.getByText(/already finished, so it stays/)).toBeTruthy();
  });

  it("says when it failed; one that is already gone counts as discarded", async () => {
    let status = 503;
    const { dialog, press } = await openDialog({
      "DELETE /api/v1/workouts/w9?status=draft": () => answer(status, {}),
    });
    await press("Discard");
    expect(dialog.getByText(/could not be discarded/)).toBeTruthy();
    status = 404;
    await press("Discard");
    expect(screen.getByRole("button", { name: "Start Legs" })).toBeTruthy();
  });
});

describe("last sessions (#572)", () => {
  const open = async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Last sessions of Legs" }));

  it("reads them on request and shows day, duration, reps and weight; the newest is open", async () => {
    const api = fakeApi({
      trainings: [training()],
      sessions: [session("w2", "2026-12-21"), session("w1", "2026-12-19")],
    });
    render(<TrainingView fetchImpl={api} />);
    await screen.findByRole("article", { name: "Legs" });
    const read = () => api.mock.calls.filter(([url]) => String(url).endsWith("/workouts")).length;
    expect(read()).toBe(0);
    await open();
    const newest = await screen.findByRole("button", { name: /Mon 21 Dec\s*29 min/ });
    const older = screen.getByRole("button", { name: /Sat 19 Dec/ });
    expect(newest.getAttribute("aria-expanded")).toBe("true");
    expect(older.getAttribute("aria-expanded")).toBe("false");
    // Hidden details are not in the accessibility tree: one table, the newest one's.
    const table = within(screen.getByRole("table"));
    expect(table.getByRole("rowheader", { name: "Goblet squat" })).toBeTruthy();
    expect(table.getByText("12 · 11 · –")).toBeTruthy();
    expect(table.getByText("14,5 kg")).toBeTruthy();
    fireEvent.click(older);
    expect(screen.getAllByRole("table")).toHaveLength(2);

    await open(); // closed
    expect(screen.queryByRole("table")).toBeNull();
    await open();
    expect(read()).toBe(1);
  });

  it("shows a warm-up without reps (#616)", async () => {
    const api = fakeApi({
      trainings: [training({ isWarmup: true })],
      sessions: [{ ...session("w1", "2026-12-19"), isWarmup: true }],
    });
    render(<TrainingView fetchImpl={api} />);
    await open();
    expect(await screen.findByRole("button", { name: /Sat 19 Dec\s*29 min/ })).toBeTruthy();
    const table = within(screen.getByRole("table"));
    expect(table.getByRole("rowheader", { name: "Goblet squat" })).toBeTruthy();
    expect(table.getByText("14,5 kg")).toBeTruthy();
    expect(table.queryByRole("columnheader", { name: "Reps per round" })).toBeNull();
    expect(table.queryByText("12 · 11 · –")).toBeNull();
  });

  it("shows a hint when there is none yet", async () => {
    render(<TrainingView fetchImpl={fakeApi({ trainings: [training()] })} />);
    await open();
    expect(await screen.findByText(/No finished session yet/)).toBeTruthy();
  });

  it("can be tried again when loading fails", async () => {
    let calls = 0;
    const api = fakeApi({
      trainings: [training()],
      "GET /api/v1/trainings/t1/workouts": () =>
        ++calls === 1 ? answer(500, {}) : answer(200, { data: [session("w1", "2026-12-19")] }),
    });
    render(<TrainingView fetchImpl={api} />);
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Sat 19 Dec/ })).toBeTruthy();
  });

  it("names an exercise that was deleted since", async () => {
    const api = fakeApi({
      trainings: [training()],
      exercises: [SQUAT],
      sessions: [session("w1", "2026-12-19")],
    });
    render(<TrainingView fetchImpl={api} />);
    await open();
    expect(await screen.findByRole("rowheader", { name: "Deleted exercise" })).toBeTruthy();
  });
});
