// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import QuickAddHighlight from "@/features/quick-add/components/QuickAddHighlight";
import { parseQuickAdd, type QuickAddToken } from "@/features/quick-add/lib/parseQuickAdd";
import { localDate, makeLabel } from "@/lib/test/factories";

afterEach(cleanup);

const labels = [makeLabel({ id: "h", name: "health" }), makeLabel({ id: "w", name: "work" })];
const NOW = localDate(2026, 10, 7, 10);

function drawn(text: string, tokens: QuickAddToken[]): string {
  const { container } = render(<QuickAddHighlight text={text} tokens={tokens} labels={labels} />);
  // The layer ends in one space that keeps it as wide as the input (see the component).
  return (container.textContent ?? "").slice(0, -1);
}

describe("QuickAddHighlight (#500)", () => {
  it("draws the text once after completing a date word behind tags", () => {
    for (const text of ["Band #health #work !medium morge", "Band #health #work !medium morgen"]) {
      const { tokens } = parseQuickAdd(text, { now: NOW, labels });
      expect(drawn(text, tokens)).toBe(text);
    }
  });

  it("skips a token that overlaps the previous one instead of repeating text", () => {
    const text = "Band #health #work morgen";
    const { tokens } = parseQuickAdd(text, { now: NOW, labels });
    const overlapping = { ...tokens[0], id: "x", start: 5, end: text.length };
    const sorted = [tokens[0], overlapping, ...tokens.slice(1)];
    expect(drawn(text, sorted)).toBe(text);
  });
});
