// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import BottomTabBar from "@/app/(app)/_components/BottomTabBar";

vi.mock("next/navigation", () => ({ usePathname: () => "/learn" }));
vi.mock("@/features/command-palette/components/CommandPaletteProvider", () => ({
  useCommandPalette: () => ({ openPalette: vi.fn() }),
}));
vi.mock("@/features/theme/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/features/auth/components/AccountMoreItems", () => ({ default: () => null }));

afterEach(cleanup);

function moreLinks(isOwner: boolean) {
  render(<BottomTabBar isOwner={isOwner} />);
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  return screen.getAllByRole("link").map((link) => link.getAttribute("href"));
}

describe("BottomTabBar owner entries (#469, #510)", () => {
  it("lists Learn and Training right under Stats in the More menu for the owner", () => {
    const hrefs = moreLinks(true);
    const stats = hrefs.indexOf("/stats");
    expect(hrefs.slice(stats + 1, stats + 3)).toEqual(["/learn", "/training"]);
  });

  it("shows neither Learn nor Training for everyone else", () => {
    const hrefs = moreLinks(false);
    expect(hrefs).not.toContain("/learn");
    expect(hrefs).not.toContain("/training");
  });
});
