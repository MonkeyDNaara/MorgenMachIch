// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import DashboardBand from "@/features/dashboard/components/DashboardBand";

afterEach(cleanup);

const widgets = [
  { id: "yesterday", node: <p>Yesterday card</p> },
  { id: "this-week", node: <p>This week card</p> },
];

const wide = [
  { id: "training", node: <p>Training row</p> },
  { id: "learn", node: <p>Learn row</p> },
];

function textOrder(): string[] {
  return screen.getAllByText(/card|row/).map((node) => node.textContent ?? "");
}

describe("DashboardBand (#465)", () => {
  it("keeps one DOM order: Important, the widgets, then the wide rows", () => {
    render(<DashboardBand important={<p>Important card</p>} widgets={widgets} wide={wide} />);
    expect(textOrder()).toEqual([
      "Important card",
      "Yesterday card",
      "This week card",
      "Training row",
      "Learn row",
    ]);
  });

  it("lets the wide rows span every column and sit after Important on mobile", () => {
    render(<DashboardBand important={<p>Important card</p>} widgets={widgets} wide={wide} />);
    for (const row of ["Training row", "Learn row"]) {
      const slot = screen.getByText(row).parentElement!;
      expect(slot.className).toContain("md:col-span-full");
      expect(slot.className).toContain("order-2");
    }
  });

  it("renders no empty slot without a wide row, and no skip link or collapse toggle", () => {
    const { container } = render(
      <DashboardBand important={<p>Important card</p>} widgets={widgets} />,
    );
    expect(container.firstElementChild?.children).toHaveLength(3);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
