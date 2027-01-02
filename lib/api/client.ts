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
 * How long a call may take before it counts as failed (#564). Long on purpose: Render's free
 * plan needs about a minute to wake the server up, and that must not look like an error.
 */
const TIMEOUT_MS = 90_000;
/** Import, export and delete-all move the whole account. */
export const ACCOUNT_TIMEOUT_MS = 180_000;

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

  /**
   * No answer or a server error: trying again may help. A 4xx answer won't change, and after a
   * timeout the server may still have done the work (#564), so nothing is sent again by itself.
   * That includes the server's own `503 timeout` of a complete read (#663).
   */
  get retryable(): boolean {
    return this.code !== "timeout" && (this.status === 0 || this.status >= 500);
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

function timeoutError(method: string): ApiRequestError {
  return new ApiRequestError(
    0,
    "timeout",
    method === "GET"
      ? "The server didn't answer in time. Try again."
      : "The server didn't answer in time. Check whether your change was saved before you try again.",
  );
}

/**
 * Sends the request and reads the answer with `read`, both within `timeoutMs`: an answer whose
 * body never ends counts as a timeout too.
 */
async function send<T>(
  path: string,
  init: RequestInit & { method: string },
  { fetchImpl, timeoutMs }: { fetchImpl: typeof fetch; timeoutMs: number },
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(path, { ...init, cache: "no-store", signal });
  } catch {
    throw signal.aborted
      ? timeoutError(init.method)
      : new ApiRequestError(0, "network", NETWORK_MESSAGE);
  }
  try {
    return await read(response);
  } catch (error) {
    throw signal.aborted ? timeoutError(init.method) : error;
  }
}

export type ApiRequestInit = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Calls `path` and returns the answer's `data`, checked with `schema`. Writes always send
 * `Content-Type: application/json` (the API's CSRF rule, also without a body); `204` resolves
 * `undefined`. Throws `ApiRequestError` for no answer, an error answer or a broken contract.
 */
export async function apiRequest<T>(
  schema: z.ZodType<T>,
  path: string,
  { method = "GET", body, fetchImpl = fetch, timeoutMs = TIMEOUT_MS }: ApiRequestInit = {},
): Promise<T> {
  return send(
    path,
    {
      method,
      headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { fetchImpl, timeoutMs },
    async (response) => {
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
    },
  );
}

/**
 * A `GET` whose answer is a file, not `{ data }` (the backup export, #553): its text and the
 * file name from `Content-Disposition`. Errors as in `apiRequest`.
 */
export async function apiDownload(
  path: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = ACCOUNT_TIMEOUT_MS,
): Promise<{ text: string; fileName: string | null }> {
  return send(path, { method: "GET" }, { fetchImpl, timeoutMs }, async (response) => {
    if (!response.ok) throw await failureOf(response);
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
    return { text: await response.text(), fileName };
  });
}
