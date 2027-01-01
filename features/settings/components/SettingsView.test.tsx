// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SettingsView from "@/features/settings/components/SettingsView";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";

// Only which sections are composed matters here; these need a session, a theme or the browser.
vi.mock("@/features/auth/components/AccountSection", () => ({ default: () => null }));
vi.mock("@/features/theme/components/AppearanceSection", () => ({ default: () => null }));
vi.mock("@/features/pwa/components/InstallSection", () => ({ default: () => null }));
vi.mock("@/features/settings/components/ApiKeysSection", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function headings(isOwner: boolean): string[] {
  const api = createFakeApi();
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  render(<SettingsView isOwner={isOwner} />, { wrapper: Wrapper });
  return screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent ?? "");
}

describe("SettingsView (#636)", () => {
  it("shows the owner the training data below the restore section", () => {
    const shown = headings(true);
    expect(shown[shown.indexOf("Restore from backup") + 1]).toBe("Training data");
  });

  it("doesn't show it to anyone else", () => {
    expect(headings(false)).not.toContain("Training data");
  });
});
