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

  it("describes the e-mail confirmation, not an invite code, and the real limit windows", () => {
    const text = noticeText();
    expect(text).toContain("bestätigst du deine E-Mail-Adresse mit einem Code");
    expect(text).not.toMatch(/Einladung/);
    expect(text).toContain("15 Minuten bzw. eine Stunde");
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

  it("names dashboard entries in storage, export and deletion (#640)", () => {
    const text = noticeText();
    expect(text).toContain("Dazu kommen Dashboard-Einträge");
    expect(text).toContain("aber keine Vorschläge und wartenden Punkte");
    expect(text).toContain("Wiederholungen und Dashboard-Einträge sofort und endgültig");
    expect(text).toContain(
      "Einzeln gelöschte Dashboard-Einträge werden sofort endgültig entfernt.",
    );
    expect(text).toContain(
      "Aufgaben, Labels und Wiederholungen sowie Dashboard-Einträge, die vor Einführung dieser Regel gelöscht wurden, sind zunächst nur als gelöscht markiert",
    );
  });

  it("says that new dashboard entries exist only in the operator's account or from a backup (#673)", () => {
    const text = noticeText();
    expect(text).toContain("Neue entstehen derzeit nur im Konto des Betreibers");
    expect(text).toContain("nur, wenn du eine Backup-Datei importierst");
    expect(text).not.toContain("deine Automatisierungen über die API anlegen");
  });

  it("names the operator's own export of the training data (#636)", () => {
    const text = noticeText();
    expect(text).toContain("„Export backup“ enthält sie nicht");
    expect(text).toContain("mit „Export training“ als eigene Datei");
  });

  it("says when deleted entries are gone for good (#412)", () => {
    const text = noticeText();
    expect(text).toContain("Nach 30 Tagen entfernt eine automatische Bereinigung sie endgültig");
    expect(text).toContain(
      "Ein einzeln gelöschter Termin einer Wiederholung bleibt auch nach 30 Tagen markiert, solange sein Datum nicht vorbei ist, damit er nicht neu angelegt wird.",
    );
    expect(text).toContain("werden die ältesten schon früher endgültig entfernt");
    expect(text).not.toContain("geplant");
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
