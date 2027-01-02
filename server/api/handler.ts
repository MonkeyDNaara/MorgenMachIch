import "server-only";
import { ApiError, errorToResponse } from "@/server/api/errors";
import { createParallelLimiter } from "@/server/api/parallelLimit";
import { checkRequest } from "@/server/api/security";
import { releaseWhenSent } from "@/server/api/sending";
import type { ApiKeyScope } from "@/lib/types/apiKeys";
import { readBearer } from "@/server/auth/apiKey";
import type { RateLimiter } from "@/server/auth/rateLimit";
import { errorResponse, type AuthResult } from "@/server/auth/requireUser";
import type { KeyIdentity } from "@/server/services/apiKeys";
import type { Services } from "@/server/services";
import type { RecordSource } from "@/server/services/context";

/**
 * What a route needs (#455, #315). Sessions may use every route. An API key needs the
 * scope of the same name (`read`, `write`, `health:read`, `dashboard:write`); `delete` and `session` routes
 * are never open to keys (decisions 5 and 2 of #315: no deletes, training writes and the
 * key management only with a session).
 */
export type Access = "read" | "write" | "health:read" | "dashboard:write" | "delete" | "session";

/** How the request signed in: the app's session, or an API key with its name and scopes. */
export type Credential =
  | { kind: "session" }
  | { kind: "key"; keyId: string; name: string; scopes: readonly ApiKeyScope[] };

/** Whether the credential may use a route that needs `access`. */
export function canAccess(credential: Credential, access: Access): boolean {
  if (credential.kind === "session") return true;
  if (access === "delete" || access === "session") return false;
  return credential.scopes.includes(access);
}

export type HandlerArgs<P> = {
  api: Services;
  request: Request;
  params: P;
  credential: Credential;
};

export type HandlerDeps = {
  requireUser: () => Promise<AuthResult>;
  /**
   * API keys (#315): the key behind a Bearer secret (null = unknown / revoked / expired) and
   * the requests per key (decision 6). Both or nothing — without them every key is refused.
   */
  keys?: {
    authenticate: (secret: string) => Promise<KeyIdentity | null>;
    limiter: RateLimiter;
  };
  services: (ctx: { userId: string; source: RecordSource }) => Services;
};

/** Requests of one user that run at the same time, below the 5 pool connections all users share (#609). */
const MAX_PARALLEL_PER_USER = 3;
/** Requests of one user that may wait for a slot; the next one gets a 429. */
const MAX_WAITING_PER_USER = 50;

const INVALID_KEY = "The API key is invalid, revoked or expired.";

/**
 * Builds `handle()` (#455) — pure, so it is tested without Next or Neon; `handle.ts`
 * wires in the real session check and database. Every `/api/v1` route is one call:
 *
 *   export const GET = handle({ access: "read" }, async ({ api }) => ok(await api.getLabels()));
 *
 * Order: CSRF checks → credential: a Bearer key (401, rate limit 429) or else the session
 * (401 / 503) → access (403) → a free slot of the user, session and keys together (#609; 429
 * when too many wait) → the route → error contract. A large answer keeps its slot until it is
 * sent (#665, `releaseWhenSent`). With an `Authorization` header
 * only the key counts — there is no fallback to the cookie session (#315).
 * Every response is `Cache-Control: no-store`.
 */
export function createHandler(deps: HandlerDeps) {
  const parallel = createParallelLimiter({
    limit: MAX_PARALLEL_PER_USER,
    maxWaiting: MAX_WAITING_PER_USER,
  });

  type Signed =
    | { ok: true; userId: string; source: RecordSource; credential: Credential }
    | { ok: false; response: Response };

  async function authenticate(request: Request): Promise<Signed> {
    const bearer = readBearer(request.headers.get("authorization"));
    if (bearer === "none") {
      const session = await deps.requireUser();
      if (!session.ok) return session;
      return { ...session, credential: { kind: "session" } };
    }
    const key =
      bearer === "invalid" || !deps.keys ? null : await deps.keys.authenticate(bearer.secret);
    if (!key || !deps.keys) {
      return { ok: false, response: errorResponse(401, "unauthorized", INVALID_KEY) };
    }
    const limited = deps.keys.limiter.hit(key.keyId);
    if (!limited.allowed) {
      throw new ApiError(
        429,
        "rate_limited",
        "Too many requests for this key. Try again shortly.",
        {
          "Retry-After": String(limited.retryAfterSec),
        },
      );
    }
    return {
      ok: true,
      userId: key.userId,
      source: key.source,
      credential: { kind: "key", keyId: key.keyId, name: key.name, scopes: key.scopes },
    };
  }

  return function handle<P = Record<string, never>>(
    options: {
      access: Access;
      /** `false` for a route that waits long for another service and not for the database. */
      parallelLimit?: boolean;
    },
    fn: (args: HandlerArgs<P>) => Promise<Response>,
  ) {
    return async (request: Request, context: { params: Promise<P> }): Promise<Response> => {
      try {
        const refused = checkRequest(request);
        if (refused) throw refused;

        const auth = await authenticate(request);
        if (!auth.ok) return auth.response;
        if (!canAccess(auth.credential, options.access)) {
          throw new ApiError(403, "forbidden", "This credential may not do that.");
        }

        const api = deps.services({ userId: auth.userId, source: auth.source });
        const { credential } = auth;
        const params = await context.params;
        const run = async () => {
          const response = await fn({ api, request, params, credential });
          response.headers.set("Cache-Control", "no-store");
          return response;
        };
        if (options.parallelLimit === false) return await run();
        const release = await parallel.acquire(auth.userId);
        try {
          // An error answer can be large too, so it is sent like any other.
          return await releaseWhenSent(await run().catch(errorToResponse), request, release);
        } catch (error) {
          release();
          throw error;
        }
      } catch (error) {
        return errorToResponse(error);
      }
    };
  };
}
