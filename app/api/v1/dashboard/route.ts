import { DashboardRangeSchema } from "@/lib/types/dashboard";
import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { runFullRead } from "@/server/api/readSlot";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/dashboard?from&to` (#426, owner only): the entries of these local days (both
 * included), plus every open suggestion and waiting item whatever its day. Takes its turn with the other
 * complete reads (#658, #674), after the parameters were checked.
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const range = DashboardRangeSchema.parse(readQuery(request, ["from", "to"]));
  return runFullRead(async () => ok(await api.getDashboardEntries(range)));
});
