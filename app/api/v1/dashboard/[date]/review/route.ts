import { DailyEntryBodySchema, DashboardDateSchema } from "@/lib/types/dashboard";
import { dashboardSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `PUT /api/v1/dashboard/{date}/review` (#426, owner only): the one review entry about that day,
 * replaced if it exists.
 */
export const PUT = handle<{ date: string }>(
  { access: "dashboard:write" },
  async ({ api, request, params, credential }) => {
    requireOwner(getOwnerId(), api.ctx.userId);
    const source = dashboardSource(credential);
    readQuery(request, []);
    const { date } = DashboardDateSchema.parse(params);
    const body = DailyEntryBodySchema.parse(await readJson(request));
    return ok(await api.putDailyEntry(date, "review", body, source));
  },
);
