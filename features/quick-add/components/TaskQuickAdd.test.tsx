// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryObserver, onlineManager, type QueryClient } from "@tanstack/react-query";
import { listTasks, queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeLabel, makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";
import TaskQuickAdd from "@/features/quick-add/components/TaskQuickAdd";

let api: FakeApi;
let client: QueryClient;
const cached = () => client.getQueryData<Task[]>(queryKeys.tasks) ?? [];

function renderBar() {
  api = createFakeApi({ labels: [makeLabel({ id: "l-home", name: "home" })] });
  vi.stubGlobal("fetch", api.fetch);
  const wrapped = apiWrapper(api);
  client = wrapped.client;
  render(<TaskQuickAdd defaultDate={null} visibilityOf={() => "visible"} />, {
    wrapper: wrapped.Wrapper,
  });
  return screen.getByRole("combobox", { name: "Quick add a task" }) as HTMLInputElement;
}

beforeEach(() => onlineManager.setOnline(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("TaskQuickAdd on the API (#551)", () => {
  it("shows the task and clears the field before the server answers", async () => {
    const input = renderBar();
    const gate = api.hold();
    await userEvent.type(input, "Buy milk #home{Enter}");
    await waitFor(() => expect(input.value).toBe(""));
    expect(cached()).toMatchObject([{ title: "Buy milk", labelIds: ["l-home"], dueDate: null }]);
    expect(api.writes()).toEqual(["POST /api/v1/tasks"]);
    gate.release();
    await waitFor(() => expect(cached()[0].id).toBe(api.tasks[0].id));
  });

  it("offline: adds nothing and keeps the text with a note", async () => {
    const input = renderBar();
    onlineManager.setOnline(false);
    await userEvent.type(input, "Buy milk{Enter}");
    expect((await screen.findByRole("alert")).textContent).toMatch(/You're offline/);
    expect(input.value).toBe("Buy milk");
    expect(cached()).toEqual([]);
    expect(api.writes()).toEqual([]);
  });

  it("creates unknown #tags first and adds the task with them", async () => {
    const input = renderBar();
    await userEvent.type(input, "Plan trip #travel{Enter}");
    await waitFor(() =>
      expect(api.writes()).toEqual(["POST /api/v1/labels/ensure", "POST /api/v1/tasks"]),
    );
    const travel = api.labels.find((label) => label.name.toLowerCase() === "travel");
    expect(api.calls.at(-1)?.body).toMatchObject({ title: "Plan trip", labelIds: [travel?.id] });
    expect(await screen.findByText(/new label “travel”/i)).toBeTruthy();
  });

  it("creates a series on the server and Undo deletes it with its tasks", async () => {
    const input = renderBar();
    await userEvent.type(input, "Gym every mon 7am{Enter}");
    await screen.findByText(/Series “Gym”/);
    expect(api.writes()).toEqual(["POST /api/v1/series"]);
    expect(input.value).toBe("");
    const id = api.series[0].id;
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(api.writes()).toContain(`DELETE /api/v1/series/${id}?occurrences=all`),
    );
    expect(api.series).toEqual([]);
  });

  it("keeps the text and says so when the series is refused", async () => {
    const input = renderBar();
    api.failNext("POST", {}, "/series");
    await userEvent.type(input, "Gym every mon 7am{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn't add this series — try again.",
    );
    expect(input.value).toBe("Gym every mon 7am");
  });
});

describe("TaskQuickAdd errors and refetches (#564)", () => {
  it("shows the API's own reason when a new #tag is refused, and keeps the text", async () => {
    const input = renderBar();
    api.failNext(
      "POST",
      { status: 422, code: "validation", message: "You already have 200 labels." },
      "/labels/ensure",
    );
    await userEvent.type(input, "Plan trip #travel{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("You already have 200 labels.");
    expect(input.value).toBe("Plan trip #travel");
  });

  it("doesn't refetch the tasks for a new series while a quick add is still being sent", async () => {
    const input = renderBar();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    let finish!: () => void;
    const change = client
      .getMutationCache()
      .build(client, {
        mutationKey: queryKeys.tasks,
        mutationFn: () => new Promise<void>((resolve) => (finish = resolve)),
      })
      .execute(undefined);
    await userEvent.type(input, "Gym every mon 7am{Enter}");
    await screen.findByText(/Series “Gym”/);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.series });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.tasks });
    finish();
    await change;
    // Put off, not dropped: the series' tasks still have to show up.
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.tasks }));
  });

  it("shows the series' tasks when the quick add before it is already refetching", async () => {
    const input = renderBar();
    // The list the running refetch brings was read before the series existed.
    const answers: (() => void)[] = [];
    const real = api.fetch;
    let holdReads = true;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const response = await real(path, init);
      if (holdReads && path === "/api/v1/tasks" && (init?.method ?? "GET") === "GET") {
        await new Promise<void>((resolve) => answers.push(resolve));
      }
      return response;
    });
    // Something on screen shows the list, so an invalidated list is loaded again.
    const stop = new QueryObserver<Task[]>(client, {
      queryKey: queryKeys.tasks,
      queryFn: () => listTasks(),
    }).subscribe(() => {});
    await userEvent.type(input, "Buy milk{Enter}");
    await waitFor(() => expect(answers).toHaveLength(1));
    await userEvent.type(input, "Gym every mon 7am{Enter}");
    await screen.findByText(/Series “Gym”/);
    api.tasks = [...api.tasks, makeTask({ id: "occurrence", title: "Gym" })];
    holdReads = false;
    answers.forEach((answer) => answer());
    await waitFor(() => expect(cached().map((t) => t.title)).toEqual(["Buy milk", "Gym"]));
    stop();
  });
});

describe("TaskQuickAdd length limit (#656)", () => {
  const paste = async (input: HTMLInputElement, text: string) => {
    await userEvent.clear(input);
    await userEvent.click(input);
    await userEvent.paste(text);
  };

  it("shows the limit at 500 characters and still adds the task", async () => {
    const input = renderBar();
    await paste(input, "x".repeat(499));
    expect(screen.queryByText(/At most 500 characters/)).toBeNull();
    await userEvent.type(input, "x");
    expect(screen.getByText(/At most 500 characters for a title/)).toBeTruthy();
    await userEvent.type(input, "{Enter}");
    await waitFor(() => expect(api.writes()).toEqual(["POST /api/v1/tasks"]));
  });

  it.each([
    ["title", "x".repeat(501), "At most 500 characters for a title"],
    ["new label", `Trip #${"x".repeat(101)}`, "At most 100 characters for a label name"],
  ])("keeps a longer %s in the field and sends nothing", async (_name, text, message) => {
    const input = renderBar();
    await paste(input, text);
    expect(screen.getByRole("alert").textContent).toContain(message);
    await userEvent.type(input, "{Enter}");
    expect(input.value).toBe(text);
    expect(api.writes()).toEqual([]);
  });
});

describe("TaskQuickAdd with pasted control characters (#665)", () => {
  it("removes them from the title and a new label", async () => {
    const input = renderBar();
    await userEvent.click(input);
    await userEvent.paste("\u0001Plan\u0002 trip #tra\u0003vel");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(api.writes()).toHaveLength(2));
    const sentTo = (path: string) =>
      api.calls.find((call) => call.method === "POST" && call.path === path)?.body;
    expect(sentTo("/api/v1/labels/ensure")).toEqual({ names: ["Travel"] });
    expect(sentTo("/api/v1/tasks")).toMatchObject({ title: "Plan trip" });
    expect(await screen.findByText("Added “Plan trip” · new label “Travel”")).toBeTruthy();
  });

  it("keeps the cursor where text was pasted", async () => {
    const input = renderBar();
    await userEvent.type(input, "Buy  now");
    input.setSelectionRange(4, 4);
    await userEvent.paste("\u0001so\u0002me");
    expect(input.value).toBe("Buy some now");
    expect(input.selectionStart).toBe(8);
  });

  it("adds nothing for a text of nothing else", async () => {
    const input = renderBar();
    await userEvent.click(input);
    await userEvent.paste("\u0001");
    await userEvent.keyboard("{Enter}");
    expect(input.value).toBe("");
    expect(api.writes()).toEqual([]);
  });
});
