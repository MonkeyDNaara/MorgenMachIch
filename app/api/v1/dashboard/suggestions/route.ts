import { SuggestionsBodySchema } from "@/lib/types/dashboard";
import { managerSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `PUT /api/v1/dashboard/suggestions` (#426): replaces the open list in one step and answers the new
 * one. Items the user already decided are left out.
 */
export const PUT = handle({ access: "dashboard:write" }, async ({ api, request, credential }) => {
  const source = managerSource(credential);
  readQuery(request, []);
  const { items } = SuggestionsBodySchema.parse(await readJson(request));
  return ok(await api.replaceDashboardItems("suggestion", items, source));
});
