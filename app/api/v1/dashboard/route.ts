import { DashboardRangeSchema } from "@/lib/types/dashboard";
import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/dashboard?from&to` (#426, owner only): the entries of these local days (both
 * included), plus every open suggestion and waiting item whatever its day.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const range = DashboardRangeSchema.parse(readQuery(request, ["from", "to"]));
  return ok(await api.getDashboardEntries(range));
});
