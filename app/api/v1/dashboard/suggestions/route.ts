import { SuggestionsBodySchema } from "@/lib/types/dashboard";
import { managerSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `PUT /api/v1/dashboard/suggestions` (#426, owner only): replaces the open list in one step and
 * answers the new one. Items the user already decided are left out.
 */
export const PUT = handle({ access: "dashboard:write" }, async ({ api, request, credential }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const source = managerSource(credential);
  readQuery(request, []);
  const { items } = SuggestionsBodySchema.parse(await readJson(request));
  return ok(await api.replaceDashboardItems("suggestion", items, source));
});
