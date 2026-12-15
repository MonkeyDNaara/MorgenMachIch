// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SeriesRow from "@/features/series/components/SeriesRow";
import { makeLabel, makeSeries } from "@/lib/test/factories";

vi.mock("@/features/series/components/SeriesDrawerProvider", () => ({
  useSeriesDrawer: () => ({ openSeriesDrawer: vi.fn() }),
}));
vi.mock("@/lib/db/taskSeries", () => ({ updateTaskSeries: vi.fn() }));

afterEach(cleanup);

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
