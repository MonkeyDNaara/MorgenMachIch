import { describe, expect, it } from "vitest";
import {
  hasControlCharacter,
  removeControlCharacters,
  textToSave,
  withoutControlCharacters,
} from "@/lib/domain/controlCharacters";

const KEPT = [9, 10, 13];

describe("control characters (#665)", () => {
  it("finds and removes U+0000 to U+001F except tab and line breaks, nothing else", () => {
    for (let code = 0; code <= 0xffff; code++) {
      const char = String.fromCharCode(code);
      const refused = code < 0x20 && !KEPT.includes(code);
      if (hasControlCharacter(`a${char}b`) !== refused) throw new Error(`U+${code.toString(16)}`);
      if (removeControlCharacters(`a${char}b`) !== (refused ? "ab" : `a${char}b`)) {
        throw new Error(`U+${code.toString(16)}`);
      }
    }
  });

  it("removes every one of them", () => {
    expect(removeControlCharacters("\u0001a\u0000\u001f\tb\r\n\u0007")).toBe("a\tb\r\n");
  });

  it("trims what is left, so a text of nothing else is empty", () => {
    expect(textToSave("\u0001 Buy milk \u0002")).toBe("Buy milk");
    expect(textToSave(" \u0001 ")).toBe("");
  });

  it("cleans every text of a request and keeps the rest", () => {
    const body = { title: "a\u0001", done: false, dueDate: null, notes: undefined, n: 1 };
    expect(withoutControlCharacters({ ...body, subtasks: [{ ...body }], ids: ["x"] })).toEqual({
      ...body,
      title: "a",
      subtasks: [{ ...body, title: "a" }],
      ids: ["x"],
    });
  });
});
