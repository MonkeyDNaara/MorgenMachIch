import "server-only";
import { createHandler } from "@/server/api/handler";
import { createRateLimiter } from "@/server/auth/rateLimit";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { services } from "@/server/services";
import { authenticateApiKey } from "@/server/services/apiKeys";

/**
 * The wrapper every `/api/v1` Route Handler uses (#455): Neon Auth session or an API key
 * (#315), the service layer on the app's database, the error contract. See
 * `createHandler()` for the details.
 */
export const handle = createHandler({
  requireUser,
  keys: {
    authenticate: (secret) => authenticateApiKey(getDb(), secret),
    // 120 requests a minute per key, in memory like the auth limiter (decision 6 of #315).
    limiter: createRateLimiter({ limit: 120, windowMs: 60_000 }),
  },
  services: (ctx) => services({ db: getDb(), ...ctx }),
});
