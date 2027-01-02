import { describe, expect, it } from "vitest";
import { isTooLargeToImport } from "@/features/settings/lib/importSize";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";

describe("isTooLargeToImport (#662)", () => {
  it("accepts a file of exactly the limit, not one byte more", () => {
    expect(isTooLargeToImport("a".repeat(MAX_IMPORT_BYTES))).toBe(false);
    expect(isTooLargeToImport("a".repeat(MAX_IMPORT_BYTES + 1))).toBe(true);
  });

  it("counts bytes, not characters", () => {
    // "é" is one character and two bytes.
    expect(isTooLargeToImport("é".repeat(MAX_IMPORT_BYTES / 2))).toBe(false);
    expect(isTooLargeToImport("é".repeat(MAX_IMPORT_BYTES / 2 + 1))).toBe(true);
  });
});
