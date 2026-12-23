// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BottomTabBar from "@/app/(app)/_components/BottomTabBar";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";

const route = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("@/features/command-palette/components/CommandPaletteProvider", () => ({
  useCommandPalette: () => ({ openPalette: vi.fn() }),
}));
vi.mock("@/features/theme/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/features/auth/components/AccountMoreItems", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(pathname: string, isOwner = true) {
  route.pathname = pathname;
  const api = createFakeApi({ tasks: [makeTask({ id: "a", dueDate: new Date().toISOString() })] });
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  render(<BottomTabBar isOwner={isOwner} />, { wrapper: Wrapper });
}

const button = (name: string) => screen.getByRole("button", { name });
const hrefs = () => screen.getAllByRole("link").map((link) => link.getAttribute("href"));

describe("phone tab bar (#568)", () => {
  it("Tasks opens a menu with the four task pages; a tap on Today closes it", async () => {
    const user = userEvent.setup();
    setup("/dashboard");
    expect(hrefs()).toEqual(["/dashboard", "/training"]);
    await user.click(button("Tasks"));
    expect(button("Tasks").getAttribute("aria-expanded")).toBe("true");
    for (const href of ["/today", "/tasks", "/calendar", "/labels"])
      expect(hrefs()).toContain(href);
    expect(await screen.findByRole("link", { name: "Today, 1 open" })).toBeTruthy();
    await user.click(screen.getByRole("link", { name: /^Today/ }));
    expect(button("Tasks").getAttribute("aria-expanded")).toBe("false");
    expect(hrefs()).not.toContain("/today");
  });

  it("only one menu is open at a time, also from the keyboard", async () => {
    const user = userEvent.setup();
    setup("/dashboard");
    await user.click(button("Tasks"));
    button("More").focus();
    await user.keyboard("{Enter}");
    expect(button("Tasks").getAttribute("aria-expanded")).toBe("false");
    expect(button("More").getAttribute("aria-expanded")).toBe("true");
    expect(hrefs()).toContain("/learn");
    expect(hrefs()).not.toContain("/calendar");
  });

  it("Escape closes the Tasks menu and returns the focus to its button", async () => {
    const user = userEvent.setup();
    setup("/dashboard");
    await user.click(button("Tasks"));
    await user.tab();
    await user.keyboard("{Escape}");
    expect(button("Tasks").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button("Tasks"));
  });

  it("marks Tasks on its sub-pages and More on Learn", () => {
    setup("/calendar");
    expect(button("Tasks").getAttribute("aria-current")).toBe("true");
    expect(button("More").getAttribute("aria-current")).toBeNull();
    cleanup();
    setup("/learn");
    expect(button("Tasks").getAttribute("aria-current")).toBeNull();
    expect(button("More").getAttribute("aria-current")).toBe("true");
  });

  it("other users see neither Learn nor Training", async () => {
    const user = userEvent.setup();
    setup("/dashboard", false);
    await user.click(button("More"));
    expect(hrefs()).toContain("/settings");
    expect(hrefs()).not.toContain("/learn");
    expect(hrefs()).not.toContain("/training");
  });

  it("Stats opens a menu with one page per feature (#574)", async () => {
    const user = userEvent.setup();
    setup("/stats/training");
    expect(button("Stats").getAttribute("aria-current")).toBe("true");
    await user.click(button("Tasks"));
    await user.click(button("Stats"));
    expect(button("Tasks").getAttribute("aria-expanded")).toBe("false");
    expect(hrefs()).toEqual(["/dashboard", "/training", "/stats/tasks", "/stats/training"]);
    await user.click(screen.getByRole("link", { name: "Tasks" }));
    expect(button("Stats").getAttribute("aria-expanded")).toBe("false");
  });

  it("other users get the Stats menu with the task stats only (#574)", async () => {
    const user = userEvent.setup();
    setup("/dashboard", false);
    await user.click(button("Stats"));
    expect(hrefs()).toEqual(["/dashboard", "/stats/tasks"]);
  });
});
