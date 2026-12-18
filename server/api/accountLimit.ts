import "server-only";
import { ApiError } from "@/server/api/errors";
import { createRateLimiter, type RateLimiter } from "@/server/auth/rateLimit";

/**
 * Import and delete-all share one budget per user (#544): 5 calls in 10 minutes. Both
 * replace or erase the whole account and the import parses up to 5 MB, so one account must
 * not be able to keep the single instance busy. In memory like the key limiter (#315).
 */
export const accountWriteLimiter: RateLimiter = createRateLimiter({
  limit: 5,
  windowMs: 10 * 60_000,
});

/** Counts one call for `userId`; 429 `rate_limited` with `Retry-After` above the budget. */
export function limitAccountWrite(userId: string, limiter: RateLimiter = accountWriteLimiter) {
  const result = limiter.hit(userId);
  if (!result.allowed) {
    throw new ApiError(
      429,
      "rate_limited",
      "Too many imports or deletes. Try again in a few minutes.",
      { "Retry-After": String(result.retryAfterSec) },
    );
  }
}
