import "server-only";
import { ApiError } from "@/server/api/errors";
import { createParallelLimiter, type ParallelLimiter } from "@/server/api/parallelLimit";
import { loggableError } from "@/server/db/loggableError";

/**
 * Complete reads that run at the same time on the whole server (#658). More don't finish sooner,
 * because one process builds all answers; they only keep more data in memory.
 */
export const MAX_FULL_READS = 1;
/** Complete reads that may wait; the next one gets a 429. One user has at most 3 of them (#609). */
export const MAX_WAITING_FULL_READS = 50;
/** How long a complete read may run once it has the slot (#663). */
export const FULL_READ_LIMIT_MS = 60_000;

/**
 * Complete reads of an account in turn (#658): the task list and both exports are the largest
 * answers of the app, so all users share one slot. The rest waits without a database
 * connection or any data in memory.
 */
export const readSlot: ParallelLimiter = createParallelLimiter({
  limit: MAX_FULL_READS,
  maxWaiting: MAX_WAITING_FULL_READS,
});

/**
 * Loads an account and builds the answer in the slot. Check the request **before**, so a wrong one
 * doesn't wait. Sending isn't part of it: a slow client must not hold up the reads of others.
 * A read over the limit ends in a 503 `timeout` and gives up the slot (#663).
 */
export function runFullRead<T>(fn: () => Promise<T>): Promise<T> {
  return readSlot.run("read", () => withTimeLimit(fn));
}

/**
 * The result of `fn`, or a 503 `timeout` after the limit. A read can't be cancelled: it goes on
 * in the background, and `Promise.race` still handles how it ends. The server log gets the
 * timeout and that late end; an end within the limit is the caller's to handle.
 */
async function withTimeLimit<T>(fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const read = fn();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError(503, "timeout", "Reading your data took too long. Try again shortly."));
      console.warn(`[reads] a complete read was ended after ${FULL_READ_LIMIT_MS} ms`);
      logLateEnd(read, started);
    }, FULL_READ_LIMIT_MS);
  });
  try {
    return await Promise.race([read, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** How an abandoned read ended. Never its result: that is the user's data. */
function logLateEnd(read: Promise<unknown>, started: number): void {
  read
    .then(
      () => console.warn(`[reads] an ended read finished after ${Date.now() - started} ms`),
      (error: unknown) => console.error("[reads] an ended read failed", loggableError(error)),
    )
    // Nobody waits for this chain, so a failing log call must not reject it.
    .catch(() => {});
}
