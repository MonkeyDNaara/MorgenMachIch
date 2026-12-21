// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import DatenschutzPage from "./page";

afterEach(cleanup);

/** The page text without the site header and footer. */
function noticeText(): string {
  render(<DatenschutzPage />);
  return screen.getByRole("heading", { level: 1 }).closest("main")?.textContent ?? "";
}

describe("/datenschutz (#563)", () => {
  it("names where the account data is stored and the processors", () => {
    const text = noticeText();
    expect(text).toContain("in deinem Konto");
    expect(text).toContain("Frankfurt am Main (AWS Europe Central 1)");
    expect(text).toContain("Neon Auth");
    expect(text).toContain("Render");
  });

  it("names the session cookie", () => {
    expect(noticeText()).toContain("Session-Cookies");
  });

  it("names export, deleting all data and deleting the account", () => {
    const text = noticeText();
    expect(text).toContain("Export backup");
    expect(text).toContain("Delete all data");
    expect(text).toContain("Um dein Konto selbst zu löschen");
  });

  it("no longer claims browser-only storage or no cookies", () => {
    const text = noticeText();
    expect(text).not.toMatch(
      /Deine Daten bleiben in deinem Browser|ausschließlich lokal|IndexedDB/,
    );
    expect(text).not.toMatch(/keine Cookies/);
    expect(document.body.textContent).not.toMatch(/stay in your browser|No cookies/);
  });
});
