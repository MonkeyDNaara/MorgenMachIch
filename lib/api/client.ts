import { z } from "zod";

/**
 * The browser's way to `/api/v1` (#549, client migration #314): one request function that
 * speaks the API's error contract (`{ error: { code, message } }`, docs/API.md) and checks
 * every answer with a Zod schema, so a contract drift shows up as an error, not as a broken
 * page. Generalised from the training client (`features/training/lib/trainingApi.ts`).
 */

const NETWORK_MESSAGE = "No connection. Check the network and try again.";
const UNKNOWN_MESSAGE = "The request failed. Try again shortly.";

/**
 * Every failed call; `status` 0 means the request never got an answer. `details` holds the
 * issue messages of a 422 (e.g. one line per problem of a refused backup, #553).
 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
    this.name = "ApiRequestError";
  }

  /** No answer or a server error: trying again may help. A 4xx answer won't change. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

/**
 * The text to show for a failed call (#554): no answer or a 4xx keeps the API's own message
 * (e.g. 403 "not your label", 422 "invalid task"); a server error and anything that isn't an
 * `ApiRequestError` get `fallback`, since a 500 says nothing useful.
 */
export function messageOf(error: unknown, fallback: string): string {
  if (!(error instanceof ApiRequestError)) return fallback;
  // "unknown" = an answer without the error contract (UNKNOWN_MESSAGE), so nothing to show.
  return error.status < 500 && error.code !== "unknown" ? error.message : fallback;
}

/** Thrown when a change is attempted while the browser is offline. */
export function offlineError(): ApiRequestError {
  return new ApiRequestError(0, "network", "You're offline. Changes can't be saved right now.");
}

const IssuesSchema = z.object({ issues: z.array(z.object({ message: z.string() })) });

function errorOf(json: unknown): { code: string; message: string; details: string[] } | null {
  if (typeof json !== "object" || json === null || !("error" in json)) return null;
  const { error } = json;
  if (typeof error !== "object" || error === null) return null;
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error ? error.message : undefined;
  if (typeof code !== "string" || typeof message !== "string") return null;
  const issues = IssuesSchema.safeParse("details" in error ? error.details : undefined);
  return { code, message, details: issues.success ? issues.data.issues.map((i) => i.message) : [] };
}

/** The `ApiRequestError` of a non-2xx answer, from its error body if it has one. */
async function failureOf(response: Response): Promise<ApiRequestError> {
  const error = errorOf(await response.json().catch(() => undefined));
  return new ApiRequestError(
    response.status,
    error?.code ?? "unknown",
    error?.message ?? UNKNOWN_MESSAGE,
    error?.details,
  );
}

async function send(path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  try {
    return await fetchImpl(path, { ...init, cache: "no-store" });
  } catch {
    throw new ApiRequestError(0, "network", NETWORK_MESSAGE);
  }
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
  const response = await send(
    path,
    {
      method,
      headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    fetchImpl,
  );

  if (response.status === 204) {
    const parsed = schema.safeParse(undefined);
    if (parsed.success) return parsed.data;
    throw new ApiRequestError(204, "unknown", UNKNOWN_MESSAGE);
  }

  if (!response.ok) throw await failureOf(response);
  const json: unknown = await response.json().catch(() => undefined);
  const parsed = z.object({ data: schema }).safeParse(json);
  if (!parsed.success) throw new ApiRequestError(response.status, "unknown", UNKNOWN_MESSAGE);
  return parsed.data.data;
}

/**
 * A `GET` whose answer is a file, not `{ data }` (the backup export, #553): its text and the
 * file name from `Content-Disposition`. Errors as in `apiRequest`.
 */
export async function apiDownload(
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ text: string; fileName: string | null }> {
  const response = await send(path, { method: "GET" }, fetchImpl);
  if (!response.ok) throw await failureOf(response);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
  return { text: await response.text(), fileName };
}
