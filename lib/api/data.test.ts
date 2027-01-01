import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteAllData, downloadBackup, getDataCounts, importBackup } from "@/lib/api/data";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("timeouts of the account-wide calls (#564)", () => {
  it("gives import, export and delete-all 180 s, the counts the normal 90 s", async () => {
    const counts = {
      tasks: 0,
      taskSeries: 0,
      labels: 0,
      dashboardEntries: 0,
      dashboardItems: 0,
    };
    vi.stubGlobal("fetch", async (_path: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ data: counts })),
    );
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await importBackup({});
    await downloadBackup();
    await deleteAllData();
    await getDataCounts();
    expect(timeout.mock.calls).toEqual([[180_000], [180_000], [180_000], [90_000]]);
  });
});
