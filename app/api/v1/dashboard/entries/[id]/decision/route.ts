import { DecisionBodySchema } from "@/lib/types/dashboard";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/**
 * `POST /api/v1/dashboard/entries/{id}/decision` (#426): accept, dismiss or undo. Session only:
 * the agent that writes a suggestion can never accept it.
 */
export const POST = handle<{ id: string }>(
  { access: "session" },
  async ({ api, request, params }) => {
    readQuery(request, []);
    const { decision } = DecisionBodySchema.parse(await readJson(request));
    return ok(await api.decideDashboardEntry(params.id, decision));
  },
);
