import { handle } from "@/server/api/handle";
import { created, ok, readJson } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";

/**
 * `GET /api/v1/api-keys` (#315): the user's keys that are not revoked, newest first —
 * never a hash or a secret. Session only: a key can't list, create or revoke keys.
 */
export const GET = handle({ access: "session" }, async ({ api, request }) => {
  readQuery(request, []);
  return ok(await api.listApiKeys());
});

/**
 * `POST /api/v1/api-keys`: a new key `{ key, secret }`; the secret is in this answer only.
 * Health and dashboard scopes only for the owner (403), 10 active keys / a taken name → 409.
 */
export const POST = handle({ access: "session" }, async ({ api, request }) => {
  readQuery(request, []);
  const result = await api.createApiKey(await readJson(request), { ownerId: getOwnerId() });
  return created(result, `/api/v1/api-keys/${result.key.id}`);
});
