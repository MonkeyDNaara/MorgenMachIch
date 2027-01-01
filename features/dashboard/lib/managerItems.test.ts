import { describe, expect, it } from "vitest";
import {
  itemTitle,
  managerItems,
  managerUpdatedAt,
  updatedLabel,
} from "@/features/dashboard/lib/managerItems";
import { localDate, localIso, makeEntry, makeNote, makeTask } from "@/lib/test/factories";
import type { Task } from "@/lib/types";

const mapOf = (...tasks: Task[]) => new Map(tasks.map((task) => [task.id, task]));
const none = mapOf();
const LATER = localIso(2026, 10, 9, 9);
const LATEST = localIso(2026, 10, 9, 10);

describe("managerItems (#427)", () => {
  it("keeps the open items of one kind in the server's order", () => {
    const [a, b] = [makeEntry({ title: "A" }), makeEntry({ title: "B" })];
    const others = [
      makeEntry({ kind: "waiting", action: "confirm_check" }),
      makeEntry({ state: "dismissed" }),
      makeNote({ kind: "note" }),
    ];
    expect(managerItems([a, ...others, b], "suggestion", none, [])).toEqual([a, b]);
  });

  it("keeps what was decided on this page in its place, also when the server drops it", () => {
    const [a, b, c] = ["A", "B", "C"].map((title) => makeEntry({ title }));
    const touched = [b, a].map((entry) => ({
      entry: { ...entry, state: "accepted" as const, updatedAt: LATER },
      index: entry === a ? 0 : 1,
    }));
    const titles = (entries: (typeof touched)[number]["entry"][]) =>
      managerItems(entries, "suggestion", none, touched).map((e) => `${e.title} ${e.state}`);
    const expected = ["A accepted", "B accepted", "C open"];
    // The cached list is still the old one, then the reloaded one.
    expect(titles([a, b, c] as never)).toEqual(expected);
    expect(titles([c] as never)).toEqual(expected);
  });

  it("shows an item again once the server has a newer, open version", () => {
    const entry = makeEntry({ updatedAt: LATEST });
    const touched = [
      { entry: { ...entry, state: "accepted" as const, updatedAt: LATER }, index: 0 },
    ];
    expect(managerItems([entry], "suggestion", none, touched)).toEqual([entry]);
  });

  it("hides an item whose task is gone or was finished elsewhere", () => {
    const done = makeTask({ status: "done", updatedAt: LATER });
    const open = makeTask();
    const items = [done.id, "gone", open.id].map((taskId) =>
      makeEntry({ kind: "waiting", action: "confirm_done", taskId }),
    );
    expect(managerItems(items, "waiting", mapOf(done, open), [])).toEqual([items[2]]);
  });

  it("keeps an item after Undo while the cached task still says done", () => {
    const task = makeTask({ status: "done", updatedAt: LATER });
    const entry = makeEntry({ kind: "waiting", action: "confirm_done", taskId: task.id });
    const undone = { ...entry, updatedAt: LATEST };
    const cached = { ...entry, state: "accepted" as const, updatedAt: LATER };
    const touched = [{ entry: undone, index: 0 }];
    expect(managerItems([cached], "waiting", mapOf(task), touched)).toEqual([undone]);
  });
});

describe("itemTitle (#427)", () => {
  it("prefers the task's current title", () => {
    const task = makeTask({ title: "New name" });
    expect(itemTitle(makeEntry({ title: "Old name", taskId: task.id }), mapOf(task))).toBe(
      "New name",
    );
    expect(itemTitle(makeEntry({ title: "Idea" }), none)).toBe("Idea");
  });
});

describe("managerUpdatedAt and updatedLabel (#427)", () => {
  it("takes the time the last run gave its items, not the one of an Undo", () => {
    const run = makeEntry().updatedAt;
    expect(managerUpdatedAt([makeEntry(), makeEntry({ updatedAt: LATER }), makeEntry()])).toBe(run);
    expect(managerUpdatedAt([makeEntry(), makeEntry({ updatedAt: LATER })])).toBe(LATER);
    expect(managerUpdatedAt([makeEntry({ state: "accepted" }), makeNote({ kind: "note" })])).toBe(
      null,
    );
  });

  it("takes the end of the last good run, unless items were written later (#632)", () => {
    const runAt = localIso(2026, 10, 9, 9);
    const undone = makeEntry({ updatedAt: localIso(2026, 10, 9, 14) });
    expect(managerUpdatedAt([], runAt)).toBe(runAt);
    expect(managerUpdatedAt([makeEntry(), undone], runAt)).toBe(runAt);
    const later = localIso(2026, 10, 9, 15);
    expect(managerUpdatedAt([undone, makeEntry({ createdAt: later })], runAt)).toBe(later);
    const rewritten = [makeEntry({ updatedAt: later }), makeEntry({ updatedAt: later })];
    expect(managerUpdatedAt(rewritten, runAt)).toBe(later);
  });

  it("names the day only when it wasn't today", () => {
    const iso = localIso(2026, 10, 9, 8, 12);
    expect(updatedLabel(iso, localDate(2026, 10, 9, 23))).toBe("Updated 08:12");
    expect(updatedLabel(iso, localDate(2026, 10, 10, 0, 1))).toBe("Updated Fri 9 Oct, 08:12");
  });
});
