// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import SeriesDrawerPanel from "@/features/series/components/SeriesDrawerPanel";
import SideDrawer from "@/components/ui/SideDrawer";
import { queryKeys } from "@/lib/api/queries";
import type { TaskSeries } from "@/lib/types";
import { makeLabel, makeSeries, makeTask } from "@/lib/test/factories";
import { stubModalDialogs } from "@/lib/test/modalDialogs";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

beforeAll(stubModalDialogs);

let api: FakeApi;
let client: QueryClient;
let onClose: ReturnType<typeof vi.fn<() => void>>;
const cachedSeries = () => client.getQueryData<TaskSeries[]>(queryKeys.series) ?? [];

beforeEach(() => {
  api = createFakeApi({
    series: [makeSeries({ id: "s1", title: "Gym", notes: "Bring shoes" })],
    labels: [makeLabel({ id: "l1", name: "Health" })],
    tasks: [
      makeTask({ id: "t1", seriesId: "s1", status: "done" }),
      makeTask({ id: "t2", seriesId: "s1", status: "open" }),
    ],
  });
  vi.stubGlobal("fetch", api.fetch);
  onClose = vi.fn<() => void>();
  onlineManager.setOnline(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

/** The form inside its drawer, which stays open so the tests can look at it after `onClose`. */
function inDrawer(seriesId: string) {
  return (
    <SideDrawer open onClose={onClose} label="Edit series" initialFocus="dialog">
      <SeriesDrawerPanel seriesId={seriesId} onClose={onClose} />
    </SideDrawer>
  );
}

function setup(id = "s1", { cached = true } = {}) {
  const wrapper = apiWrapper(api);
  client = wrapper.client;
  if (!cached) client.removeQueries({ queryKey: queryKeys.series });
  render(inDrawer(id), { wrapper: wrapper.Wrapper });
}

const titleField = () => screen.findByPlaceholderText("What needs to be done?");

describe("SeriesDrawerPanel load (#552)", () => {
  it("fills the form from the cached series list", async () => {
    setup();
    expect(((await titleField()) as HTMLInputElement).value).toBe("Gym");
    expect(screen.getByText("Health")).toBeTruthy();
    expect(api.calls.filter((c) => c.path === "/api/v1/series")).toEqual([]);
  });

  it("fetches the list when it isn't cached yet", async () => {
    setup("s1", { cached: false });
    expect(((await titleField()) as HTMLInputElement).value).toBe("Gym");
    expect(api.calls.some((c) => c.path === "/api/v1/series")).toBe(true);
  });

  it("says so when the series doesn't exist", async () => {
    setup("missing");
    expect(await screen.findByText(/couldn't be found/)).toBeTruthy();
  });

  it("shows a load error instead of a blank form", async () => {
    // A 4xx is not retried (a 500 would be, twice, with a delay).
    api.failNext("GET", { status: 401, code: "unauthorized", message: "Sign in" }, "/series");
    setup("s1", { cached: false });
    expect(await screen.findByText(/couldn't be loaded/)).toBeTruthy();
    // Since #554 a 4xx keeps the API's own message.
    expect(screen.getByText("Sign in")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("SeriesDrawerPanel save (#552)", () => {
  it("patches the template, updates the cache, invalidates the tasks and closes", async () => {
    setup();
    const field = await titleField();
    await userEvent.clear(field);
    await userEvent.type(field, "Gym session");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const patch = api.calls.find((c) => c.method === "PATCH");
    expect(patch?.path).toBe("/api/v1/series/s1");
    expect(patch?.body).toMatchObject({ title: "Gym session", notes: "Bring shoes" });
    expect(patch?.body).not.toHaveProperty("active");
    expect(cachedSeries()[0].title).toBe("Gym session");
    expect(client.getQueryState(queryKeys.tasks)?.isInvalidated).toBe(true);
  });

  it("sends empty notes so clearing them sticks", async () => {
    setup();
    await userEvent.clear(await screen.findByPlaceholderText(/Add notes/));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ notes: "" });
  });

  it("shows “Saving…” while the server works and keeps the drawer open on an error", async () => {
    setup();
    await titleField();
    const gate = api.hold();
    api.failNext("PATCH");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saving…")).toBeTruthy();
    gate.release();
    expect(await screen.findByText(/Couldn't save this series/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(cachedSeries()[0].title).toBe("Gym");
  });

  it("refuses to save offline without calling the server", async () => {
    setup();
    await titleField();
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/You're offline/)).toBeTruthy();
    expect(api.writes()).toEqual([]);
  });
});

describe("SeriesDrawerPanel delete (#552)", () => {
  it("shows the counts from the server and deletes with “keep”", async () => {
    setup();
    await titleField();
    await userEvent.click(screen.getByRole("button", { name: "Delete series" }));
    expect(await screen.findByText(/keep all 2 tasks as standalone/)).toBeTruthy();
    expect(screen.getByText("Delete series + 1 upcoming open task")).toBeTruthy();

    await userEvent.click(screen.getByText(/keep all 2 tasks/));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.writes()).toEqual(["DELETE /api/v1/series/s1?occurrences=keep"]);
    expect(cachedSeries()).toEqual([]);
    expect(client.getQueryState(queryKeys.tasks)?.isInvalidated).toBe(true);
  });

  it("keeps the drawer open with the reason when the delete fails", async () => {
    setup();
    await titleField();
    await userEvent.click(screen.getByRole("button", { name: "Delete series" }));
    await screen.findByText(/keep all 2 tasks/);
    api.failNext("DELETE");
    await userEvent.click(screen.getByText(/including completed history/));
    expect(await screen.findByText("Couldn't delete this series — try again.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(cachedSeries()).toHaveLength(1);
  });
});

describe("SeriesDrawerPanel with an old list (#564)", () => {
  it("shows a change from another device instead of the cached series", async () => {
    const wrapper = apiWrapper(api);
    client = wrapper.client;
    client.setQueryData(queryKeys.series, api.series, { updatedAt: Date.now() - 60_000 });
    api.series = [{ ...api.series[0], title: "Swim" }];
    render(inDrawer("s1"), { wrapper: wrapper.Wrapper });
    expect(((await titleField()) as HTMLInputElement).value).toBe("Swim");
  });
});

describe("SeriesDrawerPanel with unsaved changes (#626)", () => {
  const question = () => screen.queryByRole("dialog", { name: "Discard changes?" });
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("closes without a question when nothing changed", async () => {
    setup();
    await titleField();
    await click("Cancel");
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks after a change; Discard closes and saves nothing", async () => {
    setup();
    await userEvent.type(await titleField(), " hard");
    await click("Close");
    expect(question()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await click("Discard");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.writes()).toEqual([]);
    expect(cachedSeries()[0].title).toBe("Gym");
  });

  it("asks after a changed rule, but not once it is taken back", async () => {
    setup();
    await titleField();
    await click("Weekly");
    await click("Cancel");
    expect(question()).toBeTruthy();
    await click("Keep editing");
    await click("Daily");
    await click("Cancel");
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SeriesDrawerPanel length limit (#656)", () => {
  const long = "x".repeat(501);
  const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  const patchBody = () => api.calls.find((c) => c.method === "PATCH")?.body;

  it("shows the limit and doesn't save a longer title", async () => {
    setup();
    const title = await screen.findByLabelText("Title");
    fireEvent.change(title, { target: { value: long } });
    expect(screen.getByRole("alert").textContent).toContain("At most 500 characters for a title");
    expect(title.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(save().disabled).toBe(true);
  });

  it("saves other changes of a series with stored longer texts, without sending them", async () => {
    api.series = [makeSeries({ id: "s1", title: long, subtaskTemplate: [{ title: long }] })];
    setup();
    fireEvent.change(await screen.findByPlaceholderText(/Add notes/), {
      target: { value: "New" },
    });
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({ notes: "New" });
    expect(patchBody()).not.toHaveProperty("title");
    expect(patchBody()).not.toHaveProperty("subtaskTemplate");
  });

  it("sends texts within the limit even if they are as loaded", async () => {
    const subtaskTemplate = [{ title: "Short" }];
    api.series = [makeSeries({ id: "s1", title: "Water plants", subtaskTemplate })];
    setup();
    await screen.findByDisplayValue("Water plants");
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({ title: "Water plants", subtaskTemplate });
  });

  it("sends changed subtasks", async () => {
    api.series = [makeSeries({ id: "s1", subtaskTemplate: [{ title: "Short" }] })];
    setup();
    fireEvent.change(await screen.findByDisplayValue("Short"), { target: { value: "Other" } });
    await userEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({ subtaskTemplate: [{ title: "Other" }] });
  });
});

it("SeriesDrawerPanel saves without pasted control characters (#665)", async () => {
  api.series = [makeSeries({ id: "s1", title: "Gym", subtaskTemplate: [{ title: "Shoes" }] })];
  setup();
  const change = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  change(await screen.findByLabelText("Title"), "\u0001 Gy\u0002m");
  change(screen.getByPlaceholderText(/Add notes/), "\u0003");
  change(screen.getByDisplayValue("Shoes"), "Shoe\u0004");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(api.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
    title: "Gym",
    notes: "",
    subtaskTemplate: [{ title: "Shoe" }],
  });
});
