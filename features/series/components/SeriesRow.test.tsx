// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import type { QueryClient } from "@tanstack/react-query";
import SeriesRow from "@/features/series/components/SeriesRow";
import { queryKeys } from "@/lib/api/queries";
import type { TaskSeries } from "@/lib/types";
import { makeLabel, makeSeries } from "@/lib/test/factories";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

vi.mock("@/features/series/components/SeriesDrawerProvider", () => ({
  useSeriesDrawer: () => ({ openSeriesDrawer: vi.fn() }),
}));

let api: FakeApi;
let client: QueryClient;
let Wrapper: ReturnType<typeof apiWrapper>["Wrapper"];

function setup(series: TaskSeries[] = []) {
  api = createFakeApi({ series });
  vi.stubGlobal("fetch", api.fetch);
  ({ client, Wrapper } = apiWrapper(api));
}

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: Wrapper });

beforeEach(() => setup());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LONG_TITLE = "Bewerbung schreiben und an drei Firmen in Berlin verschicken";

describe("SeriesRow readable titles (#537)", () => {
  it("clamps the title to two lines and shows the full title on hover", () => {
    const { container } = render(
      <SeriesRow series={makeSeries({ title: LONG_TITLE })} labels={[]} />,
    );
    const title = screen.getByText(LONG_TITLE);
    expect(title.getAttribute("title")).toBe(LONG_TITLE);
    expect(title.className).toContain("line-clamp-2");
    expect(title.className).not.toContain("truncate");
    expect((container.firstElementChild as HTMLElement).className).toContain("@container");
  });

  it("still renders label chips, the overflow count and the pause action", () => {
    const labels = ["Private", "Work", "Learn"].map((name, index) =>
      makeLabel({ id: `l${index}`, name }),
    );
    const series = makeSeries({ labelIds: ["l0", "l1", "l2"] });
    render(<SeriesRow series={series} labels={labels} />);
    expect(screen.getByText("Private")).toBeTruthy();
    expect(screen.getByText("Work")).toBeTruthy();
    expect(screen.getByText("+1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pause series" })).toBeTruthy();
  });
});

describe("SeriesRow pause / resume on the API (#552)", () => {
  it("pauses over PATCH, disables the button meanwhile and invalidates the tasks", async () => {
    const series = makeSeries({ id: "s1", title: "Gym", active: true });
    setup([series]);
    const gate = api.hold();
    render(<SeriesRow series={series} labels={[]} />);
    const button = screen.getByRole("button", { name: "Pause series" }) as HTMLButtonElement;
    await userEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    expect(api.calls.find((c) => c.method === "PATCH")).toEqual({
      method: "PATCH",
      path: "/api/v1/series/s1",
      body: { active: false },
    });
    gate.release();
    await waitFor(() =>
      expect(client.getQueryData<TaskSeries[]>(queryKeys.series)?.[0].active).toBe(false),
    );
    // Marked stale, so every screen showing tasks refetches them.
    await waitFor(() => expect(client.getQueryState(queryKeys.tasks)?.isInvalidated).toBe(true));
  });

  it("keeps the series as it was and shows a toast when the server refuses", async () => {
    const series = makeSeries({ id: "s1", title: "Gym", active: false });
    setup([series]);
    api.failNext("PATCH");
    render(<SeriesRow series={series} labels={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "Resume series" }));
    expect(await screen.findByText("Couldn't resume “Gym” — try again.")).toBeTruthy();
    expect(client.getQueryData<TaskSeries[]>(queryKeys.series)?.[0].active).toBe(false);
  });
});
