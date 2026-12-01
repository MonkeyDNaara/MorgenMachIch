import { describe, expect, it } from "vitest";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import {
  LabelCreateBodySchema,
  LabelEnsureBodySchema,
  LabelPatchBodySchema,
  MAX_ENSURE_NAMES,
  SettingsPatchBodySchema,
} from "@/lib/types/api";

describe("SettingsPatchBodySchema (#455)", () => {
  it("accepts any subset of the settings", () => {
    expect(SettingsPatchBodySchema.parse({})).toEqual({});
    expect(SettingsPatchBodySchema.parse({ timeZone: "Europe/Berlin" })).toEqual({
      timeZone: "Europe/Berlin",
    });
    expect(SettingsPatchBodySchema.parse({ statsSince: null })).toEqual({ statsSince: null });
  });

  it("refuses fields the server owns and unknown time zones", () => {
    for (const body of [{ source: "claude" }, { id: "app" }, { userId: "x" }]) {
      expect(SettingsPatchBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(SettingsPatchBodySchema.safeParse({ timeZone: "Mars/Base" }).success).toBe(false);
  });
});

describe("label body schemas (#457)", () => {
  const color = LABEL_COLOR_HEXES[0];

  it("create needs a name and a palette color, nothing the server owns", () => {
    expect(LabelCreateBodySchema.parse({ name: "work", color })).toEqual({ name: "work", color });
    for (const body of [
      { name: "work" },
      { name: "", color },
      { name: "work", color: "#123456" },
    ]) {
      expect(LabelCreateBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(LabelCreateBodySchema.safeParse({ name: "work", color, id: "x" }).success).toBe(false);
  });

  it("patch takes any subset of name and color", () => {
    expect(LabelPatchBodySchema.parse({})).toEqual({});
    expect(LabelPatchBodySchema.parse({ color })).toEqual({ color });
    expect(LabelPatchBodySchema.safeParse({ createdAt: "2026-01-01" }).success).toBe(false);
  });

  it("ensure takes 1 to MAX_ENSURE_NAMES non-empty names", () => {
    expect(LabelEnsureBodySchema.parse({ names: ["post"] })).toEqual({ names: ["post"] });
    expect(LabelEnsureBodySchema.safeParse({ names: [] }).success).toBe(false);
    expect(LabelEnsureBodySchema.safeParse({ names: [""] }).success).toBe(false);
    const tooMany = Array.from({ length: MAX_ENSURE_NAMES + 1 }, (_, i) => `l${i}`);
    expect(LabelEnsureBodySchema.safeParse({ names: tooMany }).success).toBe(false);
  });
});
