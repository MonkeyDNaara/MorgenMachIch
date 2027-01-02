// @vitest-environment jsdom
import { useEffect } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import { stubModalDialogs } from "@/lib/test/modalDialogs";
import CommandPalette from "@/features/command-palette/components/CommandPalette";
import {
  CommandPaletteProvider,
  useCommandPalette,
} from "@/features/command-palette/components/CommandPaletteProvider";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/features/tasks/components/drawer/TaskDrawerProvider", () => ({
  useTaskDrawer: () => ({ openTaskDrawer: vi.fn() }),
}));

beforeAll(() => {
  stubModalDialogs();
  Element.prototype.scrollIntoView ??= () => {}; // not in jsdom
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Opens the palette and returns its text field. */
async function openPalette() {
  const api = createFakeApi({});
  vi.stubGlobal("fetch", api.fetch);
  function Open() {
    const { openPalette } = useCommandPalette();
    useEffect(() => openPalette(), [openPalette]);
    return null;
  }
  render(
    <CommandPaletteProvider>
      <Open />
      <CommandPalette />
    </CommandPaletteProvider>,
    { wrapper: apiWrapper(api).Wrapper },
  );
  return screen.findByLabelText("Search tasks and commands");
}

it.each([
  ["title", 500, (n: number) => "x".repeat(n)],
  ["new label", 100, (n: number) => `Trip #${"x".repeat(n)}`],
])("says why a too long %s can't be added (#656)", async (_name, max, text) => {
  const field = await openPalette();
  fireEvent.change(field, { target: { value: text(max) } });
  expect(screen.getByRole("option", { name: /^Add “/ })).toBeTruthy();
  expect(field.getAttribute("aria-invalid")).toBeNull();

  fireEvent.change(field, { target: { value: text(max + 1) } });
  expect(screen.queryByRole("option", { name: /^Add “/ })).toBeNull();
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const hint = document.getElementById(field.getAttribute("aria-describedby")!);
  expect(hint?.textContent).toContain(`At most ${max} characters`);
});

it("removes pasted control characters (#665)", async () => {
  const field = await openPalette();
  fireEvent.change(field, { target: { value: "\u0001Trip\u0002 #tra\u0003vel" } });
  expect((field as HTMLInputElement).value).toBe("Trip #travel");
  expect(screen.getByRole("option", { name: /^Add “Trip”/ })).toBeTruthy();
});
