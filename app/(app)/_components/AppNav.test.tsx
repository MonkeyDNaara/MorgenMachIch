// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AppNav from "@/app/(app)/_components/AppNav";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";

const route = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("@/features/command-palette/components/CommandPaletteProvider", () => ({
  useCommandPalette: () => ({ openPalette: vi.fn() }),
}));
vi.mock("@/features/theme/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/features/auth/components/AccountNavEntry", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(pathname: string, isOwner = true) {
  route.pathname = pathname;
  const dueDate = new Date().toISOString();
  const api = createFakeApi({
    tasks: [makeTask({ id: "a", dueDate }), makeTask({ id: "b", dueDate })],
  });
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  const view = render(<AppNav isOwner={isOwner} />, { wrapper: Wrapper });
  const goTo = (next: string) => {
    route.pathname = next;
    view.rerender(<AppNav isOwner={isOwner} />);
  };
  return { goTo };
}

const group = () => screen.getByRole("button", { name: "Tasks" });
const expanded = () => group().getAttribute("aria-expanded");
const current = () =>
  screen.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page");
const SUB_PAGES = ["Today", "All Tasks", "Calendar", "Labels"];

describe("Tasks group in the sidebar and rail (#568)", () => {
  it("a click shows the four sub-pages and stays on the current page", async () => {
    const user = userEvent.setup();
    setup("/dashboard");
    expect(expanded()).toBe("false");
    expect(screen.queryByRole("link", { name: "Today" })).toBeNull();
    await user.click(group());
    expect(expanded()).toBe("true");
    const list = screen.getByRole("list", { name: "Tasks" });
    expect(within(list).getAllByRole("link")).toHaveLength(4);
    for (const name of SUB_PAGES) expect(within(list).getByRole("link", { name })).toBeTruthy();
    expect(current().map((link) => link.getAttribute("href"))).toEqual(["/dashboard"]);
    await user.click(group());
    expect(expanded()).toBe("false");
  });

  it("is open on a sub-page, which is marked as the current page", () => {
    setup("/calendar");
    expect(expanded()).toBe("true");
    expect(current().map((link) => link.getAttribute("aria-label"))).toEqual(["Calendar"]);
    expect(group().getAttribute("aria-current")).toBeNull();
  });

  it("Enter and Space toggle it from the keyboard", async () => {
    const user = userEvent.setup();
    setup("/settings");
    group().focus();
    await user.keyboard("{Enter}");
    expect(expanded()).toBe("true");
    await user.keyboard(" ");
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(group());
  });

  it("collapsed on a sub-page, the group itself shows where the user is", async () => {
    const user = userEvent.setup();
    setup("/labels");
    await user.click(group());
    expect(screen.queryByRole("link", { name: "Labels" })).toBeNull();
    expect(group().getAttribute("aria-current")).toBe("true");
  });

  it("opens again when another sub-page is reached, and stays open when leaving", async () => {
    const user = userEvent.setup();
    const { goTo } = setup("/today");
    await user.click(group());
    goTo("/calendar");
    expect(expanded()).toBe("true");
    goTo("/settings");
    expect(expanded()).toBe("true");
  });

  it("the open-task count sits at Today, and at Tasks while collapsed", async () => {
    const user = userEvent.setup();
    setup("/today");
    const today = screen.getByRole("link", { name: "Today" });
    expect(await within(today).findByText("2")).toBeTruthy();
    expect(within(group()).queryByText("2")).toBeNull();
    await user.click(group());
    expect(within(group()).getByText("2")).toBeTruthy();
  });

  it("other users see neither Learn nor Training", () => {
    setup("/dashboard", false);
    expect(screen.queryByRole("link", { name: "Learn" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Training" })).toBeNull();
  });
});

describe("Stats group (#574)", () => {
  const stats = () => screen.getByRole("button", { name: "Stats" });
  const pages = () =>
    within(screen.getByRole("list", { name: "Stats" }))
      .getAllByRole("link")
      .map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")]);

  it("has one page per feature and is open on them", () => {
    setup("/stats/training");
    expect(stats().getAttribute("aria-expanded")).toBe("true");
    expect(pages()).toEqual([
      ["Tasks stats", "/stats/tasks"],
      ["Training stats", "/stats/training"],
    ]);
    expect(current().map((link) => link.getAttribute("href"))).toEqual(["/stats/training"]);
  });

  it("expands for other users too, with the task stats only", async () => {
    const user = userEvent.setup();
    setup("/dashboard", false);
    await user.click(stats());
    expect(pages()).toEqual([["Tasks stats", "/stats/tasks"]]);
  });

  it("doesn't carry the open-task count", async () => {
    setup("/dashboard");
    expect(await within(group()).findByText("2")).toBeTruthy();
    expect(within(stats()).queryByText("2")).toBeNull();
  });
});
