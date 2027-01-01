import { expect, it } from "vitest";
import {
  formatSeconds,
  pollDelay,
  secondsSince,
  withResult,
  withRun,
} from "@/features/manager/lib/managerChat";
import type { ManagerRun } from "@/lib/types/manager";

const base = { id: "a", text: "Hi", startedAt: "2026-10-09T08:00:00Z" };
const running: ManagerRun = { ...base, status: "running" };
const answered: ManagerRun = {
  ...base,
  status: "answered",
  finishedAt: "2026-10-09T08:00:09Z",
  answer: "Hello",
};

it("counts from the start, never below zero when the Mac's clock is ahead", () => {
  const start = Date.parse(base.startedAt);
  expect(secondsSince(base.startedAt, start + 12_900)).toBe(12);
  expect(secondsSince(base.startedAt, start - 5_000)).toBe(0);
});

it.each([
  [0, "0 s"],
  [59, "59 s"],
  [60, "1:00 min"],
  [185, "3:05 min"],
])("formats %i seconds as %s", (seconds, label) => expect(formatSeconds(seconds)).toBe(label));

it("asks less often the longer a run takes", () => {
  expect([0, 30, 120, 900].map(pollDelay)).toEqual([2_000, 4_000, 10_000, 10_000]);
});

it("puts a result in its place, and a late 'running' never reopens an ended run", () => {
  const other = { ...answered, id: "b" };
  expect(withResult({ runs: [other, running] }, answered)).toEqual({ runs: [other, answered] });
  expect(withResult({ runs: [answered] }, running)).toEqual({ runs: [answered] });
  expect(withResult(undefined, answered)).toBeUndefined();
});

it("adds a sent run once, also when a reload was faster", () => {
  expect(withRun(undefined, running)).toEqual({ runs: [running] });
  const other = { ...answered, id: "b" };
  expect(withRun({ runs: [other] }, running)).toEqual({ runs: [other, running] });
  expect(withRun({ runs: [other, answered] }, running)).toEqual({ runs: [other, answered] });
});
