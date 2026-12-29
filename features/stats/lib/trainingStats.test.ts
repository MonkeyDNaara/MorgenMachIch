import { describe, expect, it } from "vitest";
import type { Workout } from "@/lib/types/training";
import { localDate } from "@/lib/test/factories";
import { ROW, SQUAT, session } from "@/features/training/test/fakeApi";
import {
  axisDays,
  exerciseProgress,
  finishedSessions,
  formatMinutes,
  formatShortDate,
  trainedExerciseIds,
  trainingPeriodStats,
  withoutWarmups,
} from "@/features/stats/lib/trainingStats";

/** Wednesday; the week starts on Monday, 21 December. */
const NOW = localDate(2026, 12, 23, 12);

/** One session with the squat: a set per entry, `[kg, reps]`. */
function squats(id: string, date: string, sets: [number | null, number | null][]): Workout {
  const base = session(id, date);
  return {
    ...base,
    sets: sets.map(([weightKg, reps], i) => ({ ...base.sets[0], round: i + 1, weightKg, reps })),
  };
}

describe("trainingPeriodStats", () => {
  it("adds up sessions, minutes, sets and reps per week, only sets with reps", () => {
    // `session` has 5 sets with reps (squat 12 + 11, row 3 × 10) and one empty one.
    const finished = finishedSessions([
      session("c", "2026-12-23"),
      session("b", "2026-12-20"),
      session("a", "2026-12-14"),
    ]);
    const stats = trainingPeriodStats(finished, "4w", NOW);
    expect(stats.weeks.map((week) => [week.key, week.sessions])).toEqual([
      ["2026-11-30", 0],
      ["2026-12-07", 0],
      ["2026-12-14", 2],
      ["2026-12-21", 1],
    ]);
    expect(stats.weeks[2]).toMatchObject({ minutes: 58, sets: 10, reps: 106 });
    expect(stats.totals).toEqual({ sessions: 3, minutes: 87, sets: 15, reps: 159 });
    expect(stats.minutesPerSession).toBe(29);
  });

  it("leaves out sessions before the period; 'all' starts with the first session's week", () => {
    const finished = finishedSessions([session("a", "2026-09-02"), session("b", "2026-12-22")]);
    expect(trainingPeriodStats(finished, "12w", NOW).totals.sessions).toBe(1);
    const all = trainingPeriodStats(finished, "all", NOW);
    expect(all.totals.sessions).toBe(2);
    expect(all.weeks[0].key).toBe("2026-08-31");
    // Over the change to winter time every week still starts on a Monday.
    expect(all.weeks).toHaveLength(17);
    expect(all.weeks.every((week) => week.date.getDay() === 1)).toBe(true);
  });

  it("averages over the weeks since the first session, not over the whole period", () => {
    const finished = finishedSessions([
      session("a", "2026-12-15"),
      session("b", "2026-12-17"),
      session("c", "2026-12-22"),
    ]);
    expect(trainingPeriodStats(finished, "12w", NOW).sessionsPerWeek).toBe(1.5);
  });

  it("doesn't count an open session", () => {
    const open: Workout = { ...session("a", "2026-12-22"), status: "draft", completedAt: null };
    expect(finishedSessions([open])).toEqual([]);
  });

  it("ignores missing durations in the average and keeps a later day in this week", () => {
    const untimed: Workout = { ...session("a", "2026-12-28"), durationMin: null };
    const stats = trainingPeriodStats([untimed], "4w", NOW);
    expect(stats.weeks[3].sessions).toBe(1);
    expect(stats.minutesPerSession).toBeNull();
  });
});

describe("warm-ups (#616)", () => {
  const warmup = (id: string, date: string, durationMin: number | null = 9): Workout => ({
    ...session(id, date),
    isWarmup: true,
    durationMin,
  });
  const stats = (...sessions: Workout[]) =>
    trainingPeriodStats(finishedSessions(sessions), "4w", NOW);

  it("add their minutes to the week and change nothing else", () => {
    const before = stats(session("a", "2026-12-22"));
    const after = stats(warmup("w", "2026-12-22"), session("a", "2026-12-22"));
    expect(after.weeks[3]).toEqual({ ...before.weeks[3], minutes: 38 });
    expect(after.totals).toEqual({ ...before.totals, minutes: 38 });
    expect(after.minutesPerSession).toBe(29);
    expect(after.sessionsPerWeek).toBe(before.sessionsPerWeek);
    expect(after.sessions.map(({ id }) => id)).toEqual(["a"]);
  });

  it("don't start the average per week early", () => {
    const after = stats(warmup("w", "2026-12-01"), session("a", "2026-12-22"));
    expect(after.sessionsPerWeek).toBe(1);
  });

  it("alone give minutes, but no averages", () => {
    const only = stats(warmup("w", "2026-12-22"));
    expect(only.totals).toEqual({ sessions: 0, minutes: 9, sets: 0, reps: 0 });
    expect(only.minutesPerSession).toBeNull();
    expect(only.sessionsPerWeek).toBe(0);
  });

  it("'all' starts with the week of the first warm-up, whose minutes count", () => {
    const finished = finishedSessions([warmup("w", "2026-12-08"), session("a", "2026-12-22")]);
    expect(trainingPeriodStats(finished, "all", NOW).weeks.map((week) => week.minutes)).toEqual([
      9, 0, 29,
    ]);
  });

  it("are left out by withoutWarmups", () => {
    const sessions = [warmup("w", "2026-12-22"), session("a", "2026-12-22")];
    expect(withoutWarmups(sessions).map(({ id }) => id)).toEqual(["a"]);
  });
});

describe("exerciseProgress", () => {
  it("shows 10 kg and later 12 kg in the order of their dates", () => {
    const finished = finishedSessions([
      squats("b", "2026-12-08", [[12, 8]]),
      squats("a", "2026-12-01", [[10, 12]]),
    ]);
    const points = exerciseProgress(finished, SQUAT.id);
    expect(points.map((p) => [p.session.date, p.weightKg, p.reps])).toEqual([
      ["2026-12-01", 10, 12],
      ["2026-12-08", 12, 8],
    ]);
  });

  it("takes the best set with reps; a skipped exercise is no point", () => {
    const sets: [number | null, number | null][] = [
      [10, 12],
      [12, 6],
      [12, 8],
      [20, null],
    ];
    const finished = [squats("a", "2026-12-01", sets), squats("b", "2026-12-08", [[20, null]])];
    const points = exerciseProgress(finished, SQUAT.id);
    expect(points.map((p) => [p.weightKg, p.reps])).toEqual([[12, 8]]);
  });
});

describe("trainedExerciseIds", () => {
  it("starts with the most recently trained exercise and leaves out skipped ones", () => {
    const finished = finishedSessions([
      session("a", "2026-12-01"),
      squats("b", "2026-12-08", [[14, null]]),
    ]);
    expect(trainedExerciseIds(finished)).toEqual([SQUAT.id, ROW.id]);
    expect(trainedExerciseIds([finished[1]])).toEqual([]);
  });
});

describe("formatShortDate", () => {
  it("adds the year only when it isn't the current one", () => {
    expect(formatShortDate(localDate(2026, 12, 8), NOW)).toBe("8 Dec");
    expect(formatShortDate(localDate(2025, 12, 8), NOW)).toBe("8 Dec 2025");
  });
});

describe("axisDays", () => {
  const days = (first: Date, last: Date) =>
    axisDays(first, last, 4).map((day) => formatShortDate(day, NOW));

  it("spreads whole days, also over the change to winter time", () => {
    expect(days(localDate(2026, 12, 7), localDate(2026, 12, 15))).toEqual([
      "7 Dec",
      "9 Dec",
      "11 Dec",
      "13 Dec",
      "15 Dec",
    ]);
    expect(days(localDate(2026, 10, 23), localDate(2026, 10, 27))).toHaveLength(5);
  });

  it("names no day twice in a short range", () => {
    expect(days(localDate(2026, 12, 7), localDate(2026, 12, 9))).toEqual([
      "7 Dec",
      "8 Dec",
      "9 Dec",
    ]);
    expect(days(localDate(2026, 12, 7), localDate(2026, 12, 7))).toEqual(["7 Dec"]);
  });
});

describe("formatMinutes", () => {
  it("writes hours and minutes", () => {
    expect([0, 45, 120, 895].map(formatMinutes)).toEqual(["0 min", "45 min", "2 h", "14 h 55 min"]);
  });
});
