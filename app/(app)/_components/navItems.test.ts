import { describe, expect, it } from "vitest";
import {
  NAV_ITEMS,
  TASKS_GROUP,
  isActive,
  isGroupActive,
  mainNav,
  mobileMore,
  mobileTabs,
} from "@/app/(app)/_components/navItems";

const labels = (entries: { label: string }[]) => entries.map((entry) => entry.label);

describe("navigation order (#568)", () => {
  it("lists Dashboard, Tasks, Learn, Training, Stats for the owner", () => {
    expect(labels(mainNav(true))).toEqual(["Dashboard", "Tasks", "Learn", "Training", "Stats"]);
  });

  it("groups Today, All Tasks, Calendar and Labels under Tasks", () => {
    expect(mainNav(true)[1]).toBe(TASKS_GROUP);
    expect(TASKS_GROUP.items.map((item) => [item.label, item.href])).toEqual([
      ["Today", "/today"],
      ["All Tasks", "/tasks"],
      ["Calendar", "/calendar"],
      ["Labels", "/labels"],
    ]);
  });

  it("phone: Dashboard, Tasks, Training, Stats in the bar and Learn under More", () => {
    expect(labels(mobileTabs(true))).toEqual(["Dashboard", "Tasks", "Training", "Stats"]);
    expect(labels(mobileMore(true))).toEqual(["Learn", "Settings", "About"]);
  });

  it("shows neither Learn nor Training to other users, on desktop and on the phone", () => {
    expect(labels(mainNav(false))).toEqual(["Dashboard", "Tasks", "Stats"]);
    expect(labels(mobileTabs(false))).toEqual(["Dashboard", "Tasks", "Stats"]);
    expect(labels(mobileMore(false))).toEqual(["Settings", "About"]);
  });
});

describe("active entry (#465, #568)", () => {
  it("marks /dashboard active only on its own path", () => {
    expect(isActive("/dashboard", "/dashboard")).toBe(true);
    expect(isActive("/dashboard", "/today")).toBe(false);
    expect(isActive("/today", "/dashboard")).toBe(false);
  });

  it("the Tasks group is active on its sub-pages only", () => {
    for (const { href } of TASKS_GROUP.items) expect(isGroupActive(href, TASKS_GROUP)).toBe(true);
    expect(isGroupActive(NAV_ITEMS.statsTasks.href, TASKS_GROUP)).toBe(false);
  });
});
