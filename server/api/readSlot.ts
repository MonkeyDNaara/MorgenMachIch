import "server-only";
import { createParallelLimiter, type ParallelLimiter } from "@/server/api/parallelLimit";

/**
 * Complete reads that run at the same time on the whole server (#658). More don't finish sooner,
 * because one process builds all answers; they only keep more data in memory.
 */
export const MAX_FULL_READS = 1;
/** Complete reads that may wait; the next one gets a 429. One user has at most 3 of them (#609). */
export const MAX_WAITING_FULL_READS = 50;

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
 */
export function runFullRead<T>(fn: () => Promise<T>): Promise<T> {
  return readSlot.run("read", fn);
}
