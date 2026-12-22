import { describe, expect, it } from "vitest";
import { accountMenuPosition } from "@/features/auth/lib/accountMenuPosition";

const menu = { width: 256, height: 190 };
/** The 40 px high entry with its lower edge at `bottom`. */
const entry = (bottom: number, width: number) => ({
  left: 12,
  right: 12 + width,
  top: bottom - 40,
  bottom,
});

describe("accountMenuPosition (#583)", () => {
  it("icon rail: beside the entry, lower edges aligned", () => {
    expect(accountMenuPosition(entry(700, 40), menu, 800, "beside")).toEqual({
      left: 60,
      top: 510,
    });
  });

  it("sidebar: above the entry, left edges aligned", () => {
    expect(accountMenuPosition(entry(700, 200), menu, 800, "above")).toEqual({
      left: 12,
      top: 462,
    });
  });

  it("stays inside a low window when the entry sits near the upper edge", () => {
    expect(accountMenuPosition(entry(100, 40), menu, 390, "beside").top).toBe(8);
    expect(accountMenuPosition(entry(100, 200), menu, 390, "above").top).toBe(8);
  });

  it("stays inside the window when the entry is scrolled below the lower edge", () => {
    expect(accountMenuPosition(entry(560, 40), menu, 390, "beside").top).toBe(390 - 190 - 8);
  });
});
