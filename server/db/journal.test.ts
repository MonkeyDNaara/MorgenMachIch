import { describe, expect, it } from "vitest";
import journal from "@/server/db/migrations/meta/_journal.json";

describe("migration journal (#609)", () => {
  // Drizzle skips a migration that is older than the newest recorded one, and the health
  // check compares the same way — neither would notice it. Two branches that each add a
  // migration can end up in that state after a merge: generate the later one again.
  it("lists the migrations with strictly ascending timestamps", () => {
    const outOfOrder = journal.entries.filter(
      ({ when }, index) => index > 0 && when <= journal.entries[index - 1].when,
    );
    expect(outOfOrder.map(({ tag }) => tag)).toEqual([]);
  });
});
