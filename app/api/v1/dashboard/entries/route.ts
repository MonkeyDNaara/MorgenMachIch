import { NoteEntryBodySchema } from "@/lib/types/dashboard";
import { dashboardSource } from "@/server/api/dashboardSource";
import { handle } from "@/server/api/handle";
import { created, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/** `POST /api/v1/dashboard/entries` (#426, owner only): an important item or a note. */
export const POST = handle({ access: "dashboard:write" }, async ({ api, request, credential }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  const source = dashboardSource(credential);
  readQuery(request, []);
  const body = NoteEntryBodySchema.parse(await readJson(request));
  const entry = await api.createDashboardEntry(body, source);
  return created(entry, `/api/v1/dashboard/entries/${entry.id}`);
});
