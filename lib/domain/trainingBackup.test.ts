import { describe, expect, it } from "vitest";
import { buildBackup, serializeBackup } from "@/lib/domain/backup";
import { parseTrainingBackup, type TrainingBackupData } from "@/lib/domain/trainingBackup";
import { DEFAULT_APP_SETTINGS } from "@/lib/types";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const time = "2026-12-20T08:00:00.000Z";
const times = { createdAt: time, updatedAt: time };

const exercise = (n: number, name: string, deletedAt: string | null = null) => ({
  id: id(n),
  name,
  kind: "strength" as const,
  deletedAt,
  ...times,
});
const training = (n: number, name: string, exerciseId = id(1)) => ({
  id: id(n),
  name,
  format: "circuit" as const,
  isWarmup: false,
  workS: 40,
  restS: 20,
  rounds: 3,
  exercises: [{ exerciseId, reps: 10, weightKg: 12.5, weightChangedAt: time }],
  ...times,
});
const session = (n: number, trainingId: string | null, status: "draft" | "completed") => ({
  id: id(n),
  trainingId,
  date: "2026-12-20",
  title: "Full body",
  format: "circuit" as const,
  status,
  isWarmup: false,
  workS: 40,
  restS: 20,
  rounds: 3,
  durationMin: null,
  notes: null,
  completedAt: status === "completed" ? time : null,
  sets: [
    {
      exerciseId: id(1),
      round: 1,
      position: 0,
      reps: 10,
      weightKg: 12.5,
      durationS: null,
      distanceM: null,
    },
  ],
  ...times,
});

const valid = (): TrainingBackupData => ({
  exercises: [exercise(1, "Squat")],
  trainings: [training(10, "Full body")],
  workouts: [session(20, id(10), "completed"), session(21, id(10), "draft")],
});
const text = (data: unknown, envelope: object = {}) =>
  JSON.stringify({
    app: "morgenmachich-training",
    version: 1,
    exportedAt: time,
    skipped: { exercises: 0, trainings: 0, workouts: 0 },
    data,
    ...envelope,
  });
function errorsOf(file: string): string[] {
  const result = parseTrainingBackup(file);
  if (result.ok) throw new Error("accepted");
  return result.errors;
}

describe("parseTrainingBackup (#637)", () => {
  it("accepts a training file and returns its rows unchanged", () => {
    expect(parseTrainingBackup(text(valid()))).toEqual({
      ok: true,
      file: { exportedAt: time, data: valid() },
    });
  });

  it.each([
    ["no JSON", "{", /isn't valid JSON/],
    ["another file", "[]", /doesn't look like a MorgenMachIch training file/],
    ["a newer format", text(valid(), { version: 2 }), /newer version/],
    ["no version", text(valid(), { version: "1" }), /format version/],
    ["no export date", text(valid(), { exportedAt: "x" }), /export date/],
    ["no lists", text({ exercises: [], trainings: [] }), /missing its exercises/],
  ])("refuses %s", (_, file, message) => {
    expect(errorsOf(file)).toEqual([expect.stringMatching(message)]);
  });

  it("names the right place for a task backup", () => {
    const data = { tasks: [], taskSeries: [], labels: [], settings: DEFAULT_APP_SETTINGS };
    expect(errorsOf(serializeBackup(buildBackup(data)))).toEqual([
      'This is a backup of your tasks. Restore it under "Tasks" in "Backup and restore".',
    ]);
  });

  it("refuses a file above a limit, and accepts one exactly at it", () => {
    const names = (n: number) =>
      Array.from({ length: n }, (_, i) => exercise(i + 1, `Exercise ${i}`));
    expect(parseTrainingBackup(text({ ...valid(), exercises: names(500) })).ok).toBe(true);
    expect(errorsOf(text({ ...valid(), exercises: names(501) }))).toEqual([
      "The file has 501 exercises; at most 500 can be imported.",
    ]);
  });

  it.each([
    ["sessions", "workouts", 5001, 5000],
    ["trainings", "trainings", 501, 500],
  ])("refuses too many %s", (name, key, count, max) => {
    const rows = Array.from({ length: count }, () => ({}));
    expect(errorsOf(text({ ...valid(), [key]: rows }))).toEqual([
      `The file has ${count} ${name}; at most ${max} can be imported.`,
    ]);
  });

  it.each([
    ["an id that is no uuid", { id: "s1" }, /Session #1 .*id: Invalid id/],
    ["a time without a zone", { createdAt: "2026-12-20 08:00" }, /createdAt/],
    ["a time after 2100 in UTC", { createdAt: "2100-12-31T23:00:00-05:00" }, /createdAt/],
    ["a year Postgres can't store", { updatedAt: "0000-01-01T00:00:00Z" }, /updatedAt/],
    ["a completed session without a time", { completedAt: null }, /completion time/],
  ])("refuses %s", (_, change, message) => {
    const data = valid();
    const file = text({
      ...data,
      workouts: [{ ...data.workouts[0], ...change }, data.workouts[1]],
    });
    expect(errorsOf(file)).toEqual([expect.stringMatching(message)]);
  });

  it("refuses an id used twice, also in upper case", () => {
    const upper = "ABCDEF00-0000-4000-8000-000000000001";
    const twice = [upper, upper.toLowerCase()].map((value, i) => ({
      ...exercise(1, `Row ${i}`),
      id: value,
    }));
    const data = valid();
    expect(errorsOf(text({ ...data, exercises: [...data.exercises, ...twice] }))).toEqual([
      expect.stringMatching(/Exercise #3 has a duplicate id/),
    ]);
  });

  it("refuses a name used twice, but not the one of a deleted exercise", () => {
    const data = valid();
    const deleted = { ...data, exercises: [...data.exercises, exercise(2, "Squat", time)] };
    expect(parseTrainingBackup(text(deleted)).ok).toBe(true);
    const twice = {
      ...data,
      exercises: [...data.exercises, exercise(2, " squat ")],
      trainings: [...data.trainings, training(11, "FULL BODY")],
    };
    expect(errorsOf(text(twice))).toEqual([
      'More than one exercise is named "Squat".',
      'More than one training is named "Full body".',
    ]);
  });

  it("refuses references to something that isn't in the file", () => {
    const data = valid();
    expect(
      errorsOf(
        text({
          exercises: [exercise(2, "Row")],
          trainings: data.trainings,
          workouts: [session(20, id(99), "completed")],
        }),
      ),
    ).toEqual([
      'Training "Full body" has an exercise that isn\'t in the file.',
      "The session of 2026-12-20 has an exercise that isn't in the file.",
      "The session of 2026-12-20 belongs to a training that isn't in the file.",
    ]);
  });

  it("refuses two open sessions of one training, but not two without a training", () => {
    const data = valid();
    const free = [session(22, null, "draft"), session(23, null, "draft")];
    const file = (more: unknown[]) => text({ ...data, workouts: [...data.workouts, ...more] });
    expect(parseTrainingBackup(file(free)).ok).toBe(true);
    expect(errorsOf(file([session(22, id(10), "draft")]))).toEqual([
      'Training "Full body" has more than one open session.',
    ]);
  });

  it("lists at most 20 problems", () => {
    const errors = errorsOf(text({ ...valid(), workouts: Array.from({ length: 30 }, () => ({})) }));
    expect(errors).toHaveLength(21);
    expect(errors[20]).toBe("…and more problems.");
  });
});
