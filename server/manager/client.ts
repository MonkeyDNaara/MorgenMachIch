import "server-only";
import { z } from "zod";
import { ApiError } from "@/server/api/errors";
import type { ManagerEnv } from "@/server/env/parseManagerEnv";

/** What the script behind the n8n webhook can do (#631). Every call answers at once. */
export type ManagerAction =
  | { action: "send"; text: string }
  | { action: "run" | "cancel"; id: string }
  | { action: "messages" | "reset" | "suggest" | "status" };

/** No call waits for the agent itself; cancelling takes longest (up to about 5 s). */
export const MANAGER_TIMEOUT_MS = 20_000;

const AnswerSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["invalid", "not_found", "off", "running", "failed"]),
  }),
]);

const offline = () =>
  new ApiError(503, "manager_offline", "The Manager is offline. Is the Mac on?");

const REFUSALS = {
  invalid: () => new ApiError(422, "validation", "The Manager refused the request."),
  not_found: () => managerRunNotFound(),
  off: offline,
  running: () => new ApiError(409, "conflict", "The Manager is still working."),
  /** The script itself broke; the kind of error is in its run log on the Mac. */
  failed: () => {
    console.error("[manager] the script failed");
    return badAnswer();
  },
};

export function managerRunNotFound(): ApiError {
  return new ApiError(404, "not_found", "That message doesn't exist.");
}

function badAnswer(): ApiError {
  return new ApiError(502, "manager_bad_answer", "The Manager sent an unexpected answer.");
}

function brokenContract(action: string, issues: z.core.$ZodIssue[]): ApiError {
  // Paths and codes only: an issue's message or input could hold chat text.
  const where = issues.map((issue) => `${issue.path.join(".")} ${issue.code}`);
  console.error(`[manager] ${action}: unexpected answer`, where);
  return badAnswer();
}

type CallOptions = { fetchImpl?: typeof fetch; timeoutMs?: number };

/**
 * Calls the Manager's webhook server side with the `X-Api-Key` and validates the answer. The key,
 * the URL and the chat text never reach the browser's errors or the log.
 *
 * - `{ ok: true, data }` → the parsed data
 * - `{ ok: false, error }` → 409 `conflict` (one is running), 404, 422, or 503 when switched off
 * - JSON that breaks the contract, or a script that failed → 502 `manager_bad_answer`
 * - everything else → 503 `manager_offline`: timeout, network error, any non-2xx (wrong key, workflow
 *   not published) or no JSON (offline ngrok sends HTML)
 */
export async function callManager<T>(
  env: ManagerEnv,
  request: ManagerAction,
  schema: z.ZodType<T>,
  { fetchImpl = fetch, timeoutMs = MANAGER_TIMEOUT_MS }: CallOptions = {},
): Promise<T> {
  let json: unknown;
  try {
    const response = await fetchImpl(env.MANAGER_API_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Api-Key": env.MANAGER_API_KEY,
        // ngrok's free plan shows a browser warning page unless this header is present.
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
      // The key must not follow a redirect to another host.
      redirect: "error",
    });
    if (!response.ok) {
      console.error(`[manager] ${request.action}: n8n answered ${response.status}`);
      throw offline();
    }
    json = await response.json();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    console.error(`[manager] ${request.action}: no answer`, (error as Error)?.name);
    throw offline();
  }

  const answer = AnswerSchema.safeParse(json);
  if (!answer.success) throw brokenContract(request.action, answer.error.issues);
  if (!answer.data.ok) throw REFUSALS[answer.data.error]();
  const data = schema.safeParse(answer.data.data);
  if (!data.success) throw brokenContract(request.action, data.error.issues);
  return data.data;
}
