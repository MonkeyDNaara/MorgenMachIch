import { describe, expect, it } from "vitest";
import { isQuickAddTooLong } from "@/features/quick-add/lib/isQuickAddTooLong";
import { parseQuickAdd } from "@/features/quick-add/lib/parseQuickAdd";

const parse = (text: string) =>
  parseQuickAdd(text, { now: new Date(2027, 0, 2, 12), labels: [], newLabels: true });

describe("isQuickAddTooLong (#656)", () => {
  it.each([
    ["a title of 500 characters next to tokens", `${"x".repeat(500)} #family !high`, false],
    ["a title of 501 characters", "x".repeat(501), true],
    ["a new label of 100 characters", `Call mom #${"x".repeat(100)}`, false],
    ["a new label of 101 characters", `Call mom #${"x".repeat(101)}`, true],
  ])("%s", (_name, text, expected) => {
    expect(isQuickAddTooLong(parse(text))).toBe(expected);
  });
});
