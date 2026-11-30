import { describe, expect, it } from "vitest";
import { changesCursor, CURSOR_OVERLAP_MS, parseUpdatedSince } from "@/lib/domain/updatedSince";

describe("parseUpdatedSince", () => {
  it.each([
    ["2026-11-27T10:00:00Z", "2026-11-27T10:00:00.000Z"],
    ["2026-11-27T10:00:00.123Z", "2026-11-27T10:00:00.123Z"],
    ["2026-11-27T11:00:00+01:00", "2026-11-27T10:00:00.000Z"],
    ["2026-11-27T05:30:00-04:30", "2026-11-27T10:00:00.000Z"],
  ])("reads %s", (value, iso) => {
    expect(parseUpdatedSince(value)?.toISOString()).toBe(iso);
  });

  it.each([
    "",
    "yesterday",
    "2026-11-27",
    "2026-11-27T10:00:00",
    "2026-11-27 10:00:00Z",
    "1764237600000",
    "2026-13-01T10:00:00Z",
  ])("refuses %j", (value) => {
    expect(parseUpdatedSince(value)).toBeNull();
  });
});

describe("changesCursor", () => {
  it("lies the overlap before the request start", () => {
    const now = new Date("2026-11-27T10:00:00.000Z");
    expect(CURSOR_OVERLAP_MS).toBe(5_000);
    expect(changesCursor(now)).toBe("2026-11-27T09:59:55.000Z");
  });

  it("parses back to the same instant", () => {
    const cursor = changesCursor(new Date("2026-11-27T10:00:00.250Z"));
    expect(parseUpdatedSince(cursor)?.toISOString()).toBe(cursor);
  });
});
