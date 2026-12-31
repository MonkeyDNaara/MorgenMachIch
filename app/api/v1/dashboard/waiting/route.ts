import { WaitingBodySchema } from "@/lib/types/dashboard";
import { managerSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `PUT /api/v1/dashboard/waiting` (#426): replaces the open list in one step and answers the new
 * one. Items the user already decided are left out.
 */
export const PUT = handle({ access: "dashboard:write" }, async ({ api, request, credential }) => {
  const source = managerSource(credential);
  readQuery(request, []);
  const { items } = WaitingBodySchema.parse(await readJson(request));
  return ok(await api.replaceDashboardItems("waiting", items, source));
});
