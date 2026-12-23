// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TrainingEditorView from "@/features/training/components/TrainingEditorView";
import { answer, fakeApi, training } from "@/features/training/test/fakeApi";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  push.mockReset();
  vi.stubGlobal("matchMedia", () => ({
    matches: true, // reduced motion
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Api = ReturnType<typeof fakeApi>;
const writes = (api: Api) => api.mock.calls.filter(([, init]) => init?.method !== "GET");
const sent = (api: Api) => JSON.parse(String(writes(api).at(-1)?.[1]?.body));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const rows = () =>
  within(screen.getByRole("list", { name: "Exercises" }))
    .getAllByRole("button", { name: /^Remove / })
    .map((button) => button.getAttribute("aria-label")?.replace("Remove ", ""));

async function add(name: string) {
  type("Add exercise", name);
  fireEvent.keyDown(screen.getByLabelText("Add exercise"), { key: "Enter" });
  await screen.findByRole("button", { name: `Remove ${name}` });
}

describe("new training (#572)", () => {
  it("is created with name, settings and exercises, then the list opens", async () => {
    const api = fakeApi({});
    render(<TrainingEditorView fetchImpl={api} />);
    await screen.findByLabelText("Name");
    type("Name", " Full body ");
    type("Rounds", "4");
    await add("Goblet squat");
    type("Reps Goblet squat", "12");
    type("Weight Goblet squat", "14,5");
    await add("Lunge"); // new: "Create “Lunge”"
    click("Save");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(writes(api).at(-1)?.[0]).toBe("/api/v1/trainings");
    expect(sent(api)).toEqual({
      name: "Full body",
      format: "circuit",
      workS: 40,
      restS: 20,
      rounds: 4,
      exercises: [
        { exerciseId: "squat", reps: 12, weightKg: 14.5 },
        { exerciseId: "new", reps: null, weightKg: null },
      ],
    });
  });

  it("asks for a name and an exercise before anything is sent", async () => {
    const api = fakeApi({});
    render(<TrainingEditorView fetchImpl={api} />);
    const name = await screen.findByLabelText("Name");
    click("Save");
    expect(screen.getByRole("alert").textContent).toBe("Enter a name.");
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    type("Name", "Legs");
    click("Save");
    expect(screen.getByRole("alert").textContent).toBe("Add at least one exercise.");
    expect(writes(api)).toEqual([]);
  });
});

describe("edit training (#572)", () => {
  async function edit(routes: Parameters<typeof fakeApi>[0] = {}) {
    const api = fakeApi({ trainings: [training()], ...routes });
    render(<TrainingEditorView id="t1" fetchImpl={api} />);
    await screen.findByLabelText("Name");
    return api;
  }

  it("shows the stored values and saves the new order from the arrows", async () => {
    const api = await edit();
    expect((screen.getByLabelText("Weight Goblet squat") as HTMLInputElement).value).toBe("14,5");
    expect(rows()).toEqual(["Goblet squat", "One-arm row"]);
    click("Move Goblet squat up"); // already first
    expect(rows()).toEqual(["Goblet squat", "One-arm row"]);
    click("Move Goblet squat down");
    expect(rows()).toEqual(["One-arm row", "Goblet squat"]);
    expect(screen.getByText("Goblet squat: position 2 of 2")).toBeTruthy();
    click("Save");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/training"));
    expect(writes(api).at(-1)?.[0]).toBe("/api/v1/trainings/t1");
    expect(sent(api).exercises).toEqual([
      { exerciseId: "row", reps: 10, weightKg: null },
      { exerciseId: "squat", reps: 12, weightKg: 14.5 },
    ]);
  });

  it("removes an exercise and offers it again", async () => {
    await edit();
    click("Remove One-arm row");
    expect(rows()).toEqual(["Goblet squat"]);
    await add("One-arm row");
    expect(rows()).toEqual(["Goblet squat", "One-arm row"]);
  });

  it("keeps everything typed when the server cannot be reached", async () => {
    await edit({
      "PATCH /api/v1/trainings/t1": () => {
        throw new TypeError("Failed to fetch");
      },
    });
    type("Name", "Leg day");
    click("Save");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not be saved, your entries are still here",
    );
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Leg day");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("shows a taken name at the name field", async () => {
    await edit({
      "PATCH /api/v1/trainings/t1": () =>
        answer(422, {
          error: {
            code: "validation",
            message: "Invalid training",
            details: {
              issues: [{ path: "name", message: 'A training named "Legs" already exists' }],
            },
          },
        }),
    });
    click("Save");
    expect((await screen.findByRole("alert")).textContent).toBe(
      'A training named "Legs" already exists.',
    );
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBe("true");
  });

  it("says when the training does not exist", async () => {
    render(<TrainingEditorView id="gone" fetchImpl={fakeApi({ trainings: [training()] })} />);
    expect(await screen.findByRole("heading", { name: "Training not found" })).toBeTruthy();
    expect(screen.queryByLabelText("Name")).toBeNull();
  });
});

describe("delete training (#572)", () => {
  async function openDialog(routes: Parameters<typeof fakeApi>[0]) {
    const api = fakeApi(routes);
    render(<TrainingEditorView id="t1" fetchImpl={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete training" }));
    // jsdom has no showModal, so the dialog's content counts as hidden.
    const dialog = within(screen.getByRole("dialog", { hidden: true }));
    const press = (name: string) =>
      act(async () => void fireEvent.click(dialog.getByRole("button", { name, hidden: true })));
    return { api, dialog, press };
  }

  it("warns about an open session, and only deletes after the confirmation", async () => {
    const { api, dialog, press } = await openDialog({
      trainings: [training({ openWorkoutId: "w9" })],
    });
    expect(dialog.getByText(/did not finish is discarded/)).toBeTruthy();
    expect(writes(api)).toEqual([]);
    await press("Delete");
    expect(writes(api).map(([url, init]) => [init?.method, url])).toEqual([
      ["DELETE", "/api/v1/trainings/t1"],
    ]);
    expect(push).toHaveBeenCalledWith("/training");
  });

  it("does not mention a session when none is open; Cancel keeps the training", async () => {
    const { api, dialog, press } = await openDialog({ trainings: [training()] });
    expect(dialog.queryByText(/discarded/)).toBeNull();
    await press("Cancel");
    expect(writes(api)).toEqual([]);
    expect(push).not.toHaveBeenCalled();
  });

  it("shows an error and stays when deleting fails; an already deleted one is fine", async () => {
    let status = 503;
    const { press } = await openDialog({
      trainings: [training()],
      "DELETE /api/v1/trainings/t1": () =>
        answer(status, { error: { code: "x", message: "Try later." } }),
    });
    await press("Delete");
    expect(screen.getByText(/could not be deleted/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    status = 404;
    await press("Delete");
    expect(push).toHaveBeenCalledWith("/training");
  });
});
