import { expect, it } from "vitest";
import { runSummary, type ScheduledRun } from "@/features/manager/lib/managerStatus";
import { localDate, localIso } from "@/lib/test/factories";

const now = localDate(2026, 10, 9, 18);
const run = (kind: ScheduledRun["kind"], day: number, hour: number, ok: boolean | null) => ({
  kind,
  startedAt: localIso(2026, 10, day, hour),
  finishedAt: ok === null ? null : localIso(2026, 10, day, hour, 5),
  ok,
});

it("names the newest run that has ended, whatever the order", () => {
  const runs = [run("check-in", 9, 8, true), run("portfolio-sync", 9, 17, true)];
  expect(runSummary({ runs: [run("suggestions", 9, 18, null), ...runs] }, now)).toEqual({
    lastOk: "Portfolio sync, 17:05",
    failed: [],
  });
});

it("names a failed run with its day, also after other kinds have worked", () => {
  const runs = [run("check-in", 9, 8, true), run("job-search", 8, 9, false)];
  expect(runSummary({ runs }, now)).toEqual({
    lastOk: "Check-in, 08:05",
    failed: ["Job search, Thu 8 Oct, 09:05"],
  });
});

it("doesn't call it fine when the last run failed, and takes the start of one without an end", () => {
  const lost = { ...run("job-search", 9, 9, false), finishedAt: null };
  expect(runSummary({ runs: [lost, run("check-in", 9, 8, true)] }, now)).toEqual({
    lastOk: null,
    failed: ["Job search, 09:00"],
  });
});

it("has nothing to say before the first run", () => {
  expect(runSummary({ runs: [] }, now)).toEqual({ lastOk: null, failed: [] });
});
