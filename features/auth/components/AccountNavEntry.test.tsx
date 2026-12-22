// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AccountNavEntry from "@/features/auth/components/AccountNavEntry";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/features/auth/hooks/useAccount", () => ({
  useAccount: () => ({
    pending: false,
    email: "user@example.com",
    signOut: vi.fn(),
    signingOut: false,
    error: null,
  }),
}));

let entryBottom = 700;

beforeEach(() => {
  entryBottom = 700;
  vi.stubGlobal("innerHeight", 768);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(190);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(12, entryBottom - 40, 40, 40),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("account menu in the scrolling nav (#583)", () => {
  it("opens beside the entry and follows it while the nav scrolls", async () => {
    const user = userEvent.setup();
    render(
      <nav>
        <AccountNavEntry itemClassName="" />
      </nav>,
    );
    const button = screen.getByRole("button", { name: "Account: user@example.com" });
    await user.click(button);
    const menu = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect([menu.style.left, menu.style.top]).toEqual(["60px", "510px"]);

    entryBottom = 600;
    fireEvent.scroll(screen.getByRole("navigation"));
    expect(menu.style.top).toBe("410px");

    await user.keyboard("{Escape}");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });
});
