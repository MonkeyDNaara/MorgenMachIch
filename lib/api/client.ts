import { z } from "zod";

/**
 * The browser's way to `/api/v1` (#549, client migration #314): one request function that
 * speaks the API's error contract (`{ error: { code, message } }`, docs/API.md) and checks
 * every answer with a Zod schema, so a contract drift shows up as an error, not as a broken
 * page. Generalised from the training client (`features/training/lib/trainingApi.ts`).
 */

const NETWORK_MESSAGE = "No connection. Check the network and try again.";
const UNKNOWN_MESSAGE = "The request failed. Try again shortly.";

/** Every failed call; `status` 0 means the request never got an answer. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }

  /** No answer or a server error: trying again may help. A 4xx answer won't change. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

/** Thrown when a change is attempted while the browser is offline. */
export function offlineError(): ApiRequestError {
  return new ApiRequestError(0, "network", "You're offline. Changes can't be saved right now.");
}

function errorOf(json: unknown): { code: string; message: string } | null {
  if (typeof json !== "object" || json === null || !("error" in json)) return null;
  const { error } = json;
  if (typeof error !== "object" || error === null) return null;
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error ? error.message : undefined;
  return typeof code === "string" && typeof message === "string" ? { code, message } : null;
}

export type ApiRequestInit = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  fetchImpl?: typeof fetch;
};

/**
 * Calls `path` and returns the answer's `data`, checked with `schema`. Writes always send
 * `Content-Type: application/json` (the API's CSRF rule, also without a body); `204` resolves
 * `undefined`. Throws `ApiRequestError` for no answer, an error answer or a broken contract.
 */
export async function apiRequest<T>(
  schema: z.ZodType<T>,
  path: string,
  { method = "GET", body, fetchImpl = fetch }: ApiRequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(path, {
      method,
      headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiRequestError(0, "network", NETWORK_MESSAGE);
  }

  if (response.status === 204) {
    const parsed = schema.safeParse(undefined);
    if (parsed.success) return parsed.data;
    throw new ApiRequestError(204, "unknown", UNKNOWN_MESSAGE);
  }

  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = errorOf(json);
    throw new ApiRequestError(
      response.status,
      error?.code ?? "unknown",
      error?.message ?? UNKNOWN_MESSAGE,
    );
  }
  const parsed = z.object({ data: schema }).safeParse(json);
  if (!parsed.success) throw new ApiRequestError(response.status, "unknown", UNKNOWN_MESSAGE);
  return parsed.data.data;
}
