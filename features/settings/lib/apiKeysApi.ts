import { z } from "zod";
import {
  ApiKeyCreatedSchema,
  ApiKeySchema,
  type ApiKey,
  type ApiKeyCreateBody,
  type ApiKeyCreated,
} from "@/lib/types/apiKeys";

/**
 * Settings → API keys (#524) talks to `/api/v1/api-keys` with the session cookie. Answers are
 * checked with the shared schemas, so a contract drift shows up as an error. Every function
 * takes `fetchImpl` so tests run without a network.
 */

export type ApiKeysError = { code: string; message: string };

const NETWORK_ERROR: ApiKeysError = {
  code: "network",
  message: "No connection. Check the network and try again.",
};
const UNKNOWN_ERROR: ApiKeysError = {
  code: "unknown",
  message: "The request failed. Try again shortly.",
};

export class ApiKeysRequestError extends Error {
  constructor(
    readonly status: number,
    readonly error: ApiKeysError,
  ) {
    super(error.message);
    this.name = "ApiKeysRequestError";
  }
}

const ErrorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

async function request<T>(
  fetchImpl: typeof fetch,
  schema: z.ZodType<T> | null,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T | undefined> {
  let response: Response;
  try {
    response = await fetchImpl(path, {
      method: init.method ?? "GET",
      headers: init.method ? { "Content-Type": "application/json" } : undefined,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new ApiKeysRequestError(0, NETWORK_ERROR);
  }
  if (response.status === 204) return undefined;
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const body = ErrorBodySchema.safeParse(json);
    throw new ApiKeysRequestError(response.status, body.success ? body.data.error : UNKNOWN_ERROR);
  }
  if (!schema) return undefined;
  const parsed = z.object({ data: schema }).safeParse(json);
  if (!parsed.success) throw new ApiKeysRequestError(response.status, UNKNOWN_ERROR);
  return parsed.data.data;
}

/** Active and expired keys, newest first; revoked keys are not listed. */
export async function listApiKeys(fetchImpl: typeof fetch = fetch): Promise<ApiKey[]> {
  return (await request(fetchImpl, z.array(ApiKeySchema), "/api/v1/api-keys")) ?? [];
}

/** A new key; the answer carries the secret, which the API never shows again. */
export async function createApiKey(
  body: ApiKeyCreateBody,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiKeyCreated> {
  const created = await request(fetchImpl, ApiKeyCreatedSchema, "/api/v1/api-keys", {
    method: "POST",
    body,
  });
  if (!created) throw new ApiKeysRequestError(200, UNKNOWN_ERROR);
  return created;
}

/** Revokes a key at once; revoking it twice is fine. */
export async function revokeApiKey(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await request(fetchImpl, null, `/api/v1/api-keys/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
