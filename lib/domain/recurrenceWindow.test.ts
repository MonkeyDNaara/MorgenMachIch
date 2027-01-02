import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDateOnly } from "@/lib/date/parseDateOnly";
import { occurrencesBetween } from "@/lib/domain/recurrence";
import { dayKey, localDate, rule } from "@/lib/test/factories";
import type { RecurrenceRule } from "@/lib/types";

// The plain version of `occurrencesBetween`: every day from the start date, each one checked
// against `from`. Kept here on its own, so it can't change together with the real one.
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const mondayOf = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);

function matchesMonth(date: Date, r: RecurrenceRule): boolean {
  if (r.monthlyMode === "dayOfMonth") return date.getDate() === r.dayOfMonth;
  if (!r.nthWeekday || date.getDay() !== r.nthWeekday.weekday) return false;
  if (r.nthWeekday.n === -1) {
    const nextWeek = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7);
    return nextWeek.getMonth() !== date.getMonth();
  }
  return Math.floor((date.getDate() - 1) / 7) + 1 === r.nthWeekday.n;
}

function matches(date: Date, start: Date, r: RecurrenceRule): boolean {
  if (r.frequency === "daily") return daysBetween(startOfDay(start), date) % r.interval === 0;
  if (r.frequency === "weekly") {
    if (!r.daysOfWeek?.includes(date.getDay())) return false;
    return Math.round(daysBetween(mondayOf(start), mondayOf(date)) / 7) % r.interval === 0;
  }
  const months =
    (date.getFullYear() - start.getFullYear()) * 12 + (date.getMonth() - start.getMonth());
  return matchesMonth(date, r) && months % r.interval === 0;
}

function fromStartDate(r: RecurrenceRule, start: Date, from: Date, horizon: Date): Date[] {
  const cutoff = r.endDate ? startOfDay(parseDateOnly(r.endDate)) : null;
  const last = cutoff && cutoff < horizon ? cutoff : horizon;
  const results: Date[] = [];
  const cursor = startOfDay(start);
  while (cursor <= last) {
    if (cursor > startOfDay(from) && matches(cursor, start, r)) results.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return results;
}

const INTERVALS = [1, 2, 3, 5, 12];
const PATTERNS: Parameters<typeof rule>[0][] = [
  { frequency: "daily" },
  { frequency: "weekly", daysOfWeek: [1] },
  { frequency: "weekly", daysOfWeek: [0, 3, 6] },
  { frequency: "monthly", monthlyMode: "dayOfMonth", dayOfMonth: 1 },
  { frequency: "monthly", monthlyMode: "dayOfMonth", dayOfMonth: 29 },
  { frequency: "monthly", monthlyMode: "dayOfMonth", dayOfMonth: 31 },
  { frequency: "monthly", monthlyMode: "nthWeekday", nthWeekday: { n: 1, weekday: 0 } },
  { frequency: "monthly", monthlyMode: "nthWeekday", nthWeekday: { n: 4, weekday: 4 } },
  { frequency: "monthly", monthlyMode: "nthWeekday", nthWeekday: { n: -1, weekday: 5 } },
];
const RULES = PATTERNS.flatMap((pattern) =>
  INTERVALS.map((interval) => rule({ ...pattern, interval })),
);

// Windows over the clock changes in Europe, the US and New Zealand, and over leap days.
const FROMS = [
  localDate(2024, 2, 27, 13, 45),
  localDate(2026, 3, 7),
  localDate(2026, 3, 28, 23, 59),
  localDate(2026, 4, 4, 2, 30),
  localDate(2026, 9, 26, 0, 1),
  localDate(2026, 10, 24, 2, 30),
  localDate(2026, 10, 31, 12),
  localDate(2028, 2, 28),
];
// Days from `from` to the start date: before, on and after it.
const OFFSETS = [-400, -61, -14, -2, -1, 0, 1, 2, 9, 59, 60, 61, 80];
const OLD_STARTS = [localDate(1972, 2, 29, 9), localDate(1987, 6, 15), localDate(2000, 2, 29, 23)];
const TIMES = [
  [0, 0],
  [2, 30],
  [23, 59],
];

const plusDays = (date: Date, days: number, hour = 0, minute = 0) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour, minute);

/** Compares both versions for every rule, without an end date and `endsAfter` days after `from`. */
function expectSame(start: Date, from: Date, endsAfter: number[]) {
  const horizon = plusDays(from, 61);
  const endDates = [null, ...endsAfter.map((days) => plusDays(from, days))];
  const different: string[] = [];
  let found = 0;
  for (const base of RULES) {
    for (const end of endDates) {
      const r = { ...base, endDate: end && dayKey(end) };
      const expected = fromStartDate(r, start, from, horizon).map((day) => day.getTime());
      const actual = occurrencesBetween(r, start, from, horizon).map((day) => day.getTime());
      found += expected.length;
      if (expected.join() !== actual.join()) different.push(JSON.stringify(r));
    }
  }
  expect(different).toEqual([]);
  return found;
}

describe("occurrencesBetween — same days as a walk from the start date", () => {
  it.each(FROMS.map((from) => [dayKey(from), from] as const))(
    "start before, on and after %s",
    (_, from) => {
      let found = 0;
      for (const offset of OFFSETS) {
        for (const [hour, minute] of TIMES) {
          found += expectSame(plusDays(from, offset, hour, minute), from, [-3, 0, 1, 30]);
        }
      }
      expect(found).toBeGreaterThan(0);
    },
  );

  it.each(OLD_STARTS.map((start) => [dayKey(start), start] as const))(
    "start decades back: %s",
    (_, start) => {
      expect(expectSame(start, localDate(2026, 10, 24, 2, 30), [30])).toBeGreaterThan(0);
    },
  );
});

describe("occurrencesBetween — days it walks", () => {
  afterEach(() => vi.restoreAllMocks());

  /** How often the walk moves on by a day for a 60-day window. */
  function steps(start: Date): number {
    const from = localDate(2026, 10, 16);
    const horizon = localDate(2026, 12, 15);
    const setDate = vi.spyOn(Date.prototype, "setDate");
    occurrencesBetween(rule({ frequency: "daily", interval: 7 }), start, from, horizon);
    const calls = setDate.mock.calls.length;
    setDate.mockRestore();
    return calls;
  }

  it("starts at the first day of the window", () => {
    const recent = steps(localDate(2026, 10, 1));
    expect(recent).toBeGreaterThanOrEqual(60);
    expect(recent).toBeLessThanOrEqual(62);
    expect(steps(localDate(1970, 1, 1))).toBe(recent);
    expect(steps(localDate(1900, 1, 1))).toBe(recent);
  });

  it("keeps counting the interval from an old start date", () => {
    // 1 Jan 1900 was a Monday, so every 7th day is a Monday.
    const result = occurrencesBetween(
      rule({ frequency: "daily", interval: 7 }),
      localDate(1900, 1, 1),
      localDate(2026, 10, 16),
      localDate(2026, 11, 2),
    );
    expect(result.map(dayKey)).toEqual(["2026-10-19", "2026-10-26", "2026-11-02"]);
  });
});
