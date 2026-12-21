import { describe, expect, it } from "vitest";
import { findNameClash } from "@/features/labels/lib/findNameClash";
import { makeLabel } from "@/lib/test/factories";

const labels = [makeLabel({ id: "a", name: "Deep work" }), makeLabel({ id: "b", name: "Home" })];

describe("findNameClash (#552)", () => {
  it("finds a label with the same name the way a #tag matches", () => {
    expect(findNameClash(labels, "deep-work")?.id).toBe("a");
    expect(findNameClash(labels, "  HOME ")?.id).toBe("b");
  });

  it("returns null for a new name", () => {
    expect(findNameClash(labels, "Garden")).toBeNull();
  });

  it("ignores the label being renamed", () => {
    expect(findNameClash(labels, "Deep Work", "a")).toBeNull();
    expect(findNameClash(labels, "home", "a")?.id).toBe("b");
  });
});
