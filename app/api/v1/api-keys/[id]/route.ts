import { handle } from "@/server/api/handle";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

type Params = { id: string };

/**
 * `DELETE /api/v1/api-keys/{id}` (#315): revokes the key at once (its next request gets
 * 401); the row stays. Revoking again returns it unchanged. Session only.
 */
export const DELETE = handle<Params>({ access: "session" }, async ({ api, request, params }) => {
  readQuery(request, []);
  return ok(await api.revokeApiKey(params.id));
});
