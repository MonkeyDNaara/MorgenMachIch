import { describe, expect, it } from "vitest";
import { readQuery } from "@/server/api/query";
import { ValidationError } from "@/server/services/errors";

const at = (query: string) => new Request(`http://localhost/api/v1/labels${query}`);

function issuesOf(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    if (error instanceof ValidationError) return error.issues;
    throw error;
  }
  throw new Error("expected a ValidationError");
}

describe("readQuery (#457)", () => {
  it("returns the allowed parameters, absent ones stay undefined", () => {
    expect(readQuery(at(""), ["updatedSince"])).toEqual({});
    expect(readQuery(at("?updatedSince=2026-11-27T10%3A00%3A00Z"), ["updatedSince"])).toEqual({
      updatedSince: "2026-11-27T10:00:00Z",
    });
  });

  it("refuses unknown and repeated parameters with their name as the path", () => {
    expect(issuesOf(() => readQuery(at("?since=x"), ["updatedSince"]))).toEqual([
      { path: "since", message: "Unknown query parameter" },
    ]);
    expect(
      issuesOf(() => readQuery(at("?updatedSince=a&updatedSince=b"), ["updatedSince"])),
    ).toEqual([{ path: "updatedSince", message: "Send this query parameter only once" }]);
  });
});
