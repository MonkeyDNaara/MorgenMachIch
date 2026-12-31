import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/types";

const { after, purgeDeleted } = vi.hoisted(() => ({ after: vi.fn(), purgeDeleted: vi.fn() }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/server/services/purge", () => ({ purgeDeleted }));

const db = {} as Database;
let schedulePurge: typeof import("@/server/api/dailyPurge").schedulePurge;

beforeEach(async () => {
  vi.resetModules();
  ({ schedulePurge } = await import("@/server/api/dailyPurge"));
  purgeDeleted.mockResolvedValue({ tasks: 1, taskSeries: 0, labels: 0, dashboardEntries: 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("schedulePurge", () => {
  it("runs after the response, once per day", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const morning = new Date("2026-12-25T00:00:00Z");
    schedulePurge(db, morning);
    expect(purgeDeleted).not.toHaveBeenCalled();
    await after.mock.calls[0][0]();
    expect(purgeDeleted).toHaveBeenCalledWith(db, morning);
    expect(info).toHaveBeenCalledWith(expect.any(String), {
      tasks: 1,
      taskSeries: 0,
      labels: 0,
      dashboardEntries: 0,
    });

    schedulePurge(db, new Date("2026-12-25T23:59:59Z"));
    expect(after).toHaveBeenCalledTimes(1);
    schedulePurge(db, new Date("2026-12-26T00:00:00Z"));
    expect(after).toHaveBeenCalledTimes(2);
  });

  it("only logs a failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    purgeDeleted.mockRejectedValue(new Error("connection lost"));
    schedulePurge(db);
    await expect(after.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("tries again 10 minutes after a failure, then once per day as usual", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    purgeDeleted.mockRejectedValueOnce(new Error("lock timeout"));
    schedulePurge(db, new Date("2026-12-25T08:00:00Z"));
    schedulePurge(db, new Date("2026-12-25T08:00:01Z")); // the first run isn't finished yet
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0]();

    schedulePurge(db, new Date("2026-12-25T08:09:59Z"));
    expect(after).toHaveBeenCalledTimes(1);
    schedulePurge(db, new Date("2026-12-25T08:10:00Z"));
    expect(after).toHaveBeenCalledTimes(2);
    await after.mock.calls[1][0]();

    schedulePurge(db, new Date("2026-12-25T20:00:00Z"));
    expect(after).toHaveBeenCalledTimes(2);
  });
});
