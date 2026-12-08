import { describe, expect, it } from "vitest";
import { teaserOf } from "@/features/learning/lib/teaser";

describe("teaserOf (#468)", () => {
  it("takes the first paragraph without Markdown marks", () => {
    expect(teaserOf("A **closure** keeps `scope`, see [docs](https://x.y).\n\nSecond.")).toBe(
      "A closure keeps scope, see docs.",
    );
  });

  it("skips headings, lists and code blocks before the first paragraph", () => {
    expect(teaserOf("# Title\n\n- a\n- b\n\nThe real text.")).toBe("The real text.");
  });

  it("shortens long text at a word and adds an ellipsis", () => {
    const text = "word ".repeat(100);
    const teaser = teaserOf(text);
    expect(teaser.length).toBeLessThanOrEqual(221);
    expect(teaser.endsWith("…")).toBe(true);
  });

  it("is empty without a paragraph", () => {
    expect(teaserOf("")).toBe("");
    expect(teaserOf("- only\n- a list")).toBe("");
  });

  it("keeps the text under a heading without a blank line (#504)", () => {
    expect(teaserOf("## Die Idee\nEin Array ist wie ein Parkhaus.\n\n## Code")).toBe(
      "Ein Array ist wie ein Parkhaus.",
    );
  });

  it("never picks a line from a code block (#504)", () => {
    const explanation = [
      "## Technisch erklärt",
      "- a **list** item",
      "",
      "## Code",
      "```ts",
      "type Topic = { id: number };",
      "",
      'const topics: Topic[] = [{ id: 1, title: "Event Loop" }];',
      "```",
      "",
      "The text after the code.",
    ].join("\n");
    expect(teaserOf(explanation)).toBe("The text after the code.");
  });

  it("takes the idea paragraph of the agent's outline (#504)", () => {
    const explanation = [
      "## Die Idee",
      "Stell dir eine **Küche** vor.",
      "",
      "## Technisch erklärt",
      "- Eine LLM Chain ist ein fester Ablauf.",
      "",
      "## Code",
      "```ts",
      "",
      "const x = 1;",
      "```",
      "",
      "## Typische Fehler",
      "1. Zu viel Agent.",
    ].join("\n");
    expect(teaserOf(explanation)).toBe("Stell dir eine Küche vor.");
  });

  it("is empty when only code follows the headings, also with an unclosed fence (#504)", () => {
    expect(teaserOf("## Code\n```ts\n\nconst x = 1;\n```")).toBe("");
    expect(teaserOf("## Code\n```ts\n\nconst x = 1;")).toBe("");
  });
});
