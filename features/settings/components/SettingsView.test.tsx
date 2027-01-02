// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SettingsView from "@/features/settings/components/SettingsView";
import { apiWrapper, createFakeApi, type FakeApi } from "@/lib/test/fakeApi";

// Only which sections are composed matters here; these need a session, a theme or the browser.
vi.mock("@/features/auth/components/AccountSection", () => ({
  default: () => <h2>Account</h2>,
}));
vi.mock("@/features/theme/components/AppearanceSection", () => ({
  default: () => <h2>Appearance</h2>,
}));
vi.mock("@/features/pwa/components/InstallSection", () => ({
  default: () => <h2>App</h2>,
}));
vi.mock("@/features/settings/components/ApiKeysSection", () => ({
  default: () => <h2>API keys</h2>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(isOwner: boolean, training?: FakeApi["training"]) {
  const api = createFakeApi();
  api.training = training;
  vi.stubGlobal("fetch", api.fetch);
  const { Wrapper } = apiWrapper(api);
  render(<SettingsView isOwner={isOwner} />, { wrapper: Wrapper });
}

const headings = (level: number) =>
  screen.queryAllByRole("heading", { level }).map((h) => h.textContent ?? "");

describe("SettingsView (#670)", () => {
  it.each([true, false])("shows one h2 per card in order (owner: %s)", (isOwner) => {
    setup(isOwner);
    expect(headings(2)).toEqual([
      "Account",
      "Appearance",
      "App",
      "Stats",
      "Backup and restore",
      "API keys",
      "Danger zone",
      "About",
    ]);
  });

  it("shows the owner the blocks Tasks and Training in the backup card", () => {
    setup(true);
    expect(headings(3)).toEqual(["Tasks", "Training"]);
  });

  it("shows nobody else a training block or a text about it", async () => {
    setup(false);
    expect(headings(3)).toEqual(["Tasks"]);
    await screen.findByText(/0 tasks · 0 recurring series/);
    expect(document.body.textContent).not.toMatch(/training/i);
  });

  it("gives nobody else the hint to Training, even with training counts", async () => {
    setup(false, { trainings: 1, workouts: 3, exercises: 2 });
    await screen.findByText(/0 tasks · 0 recurring series/);
    expect(headings(3)).toEqual(["Tasks"]);
    expect(screen.queryByText(/under “Training”/)).toBeNull();
  });
});
