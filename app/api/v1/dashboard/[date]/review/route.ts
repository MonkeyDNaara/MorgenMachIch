import { DailyEntryBodySchema, DashboardDateSchema } from "@/lib/types/dashboard";
import { dashboardSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/** `PUT /api/v1/dashboard/{date}/review` (#426): the one review entry about that day, replaced if it exists. */
export const PUT = handle<{ date: string }>(
  { access: "dashboard:write" },
  async ({ api, request, params, credential }) => {
    const source = dashboardSource(credential);
    readQuery(request, []);
    const { date } = DashboardDateSchema.parse(params);
    const body = DailyEntryBodySchema.parse(await readJson(request));
    return ok(await api.putDailyEntry(date, "review", body, source));
  },
);
