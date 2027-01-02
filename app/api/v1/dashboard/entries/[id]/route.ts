import { dashboardSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { noContent } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `DELETE /api/v1/dashboard/entries/{id}` (#426, owner only): an important item or a note, 404
 * for any other kind. The one delete a key may do: the scope reaches dashboard entries only.
 */
export const DELETE = handle<{ id: string }>(
  { access: "dashboard:write" },
  async ({ api, request, params, credential }) => {
    requireOwner(getOwnerId(), api.ctx.userId);
    dashboardSource(credential);
    readQuery(request, []);
    await api.deleteDashboardEntry(params.id);
    return noContent();
  },
);
