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
 * Ended reads that may still run while the next one starts. Each keeps its database connection until
 * it finishes, so with the slot at most 3 of the pool's connections belong to complete reads.
 */
export const MAX_ENDED_READS = 2;

/**
 * Complete reads of an account in turn (#658): the task list, the dashboard entries (#674) and
 * both exports are the largest answers of the app, so all users share one slot. The rest waits without a database
 * connection or any data in memory.
 */
export const readSlot: ParallelLimiter = createParallelLimiter({
  limit: MAX_FULL_READS,
  maxWaiting: MAX_WAITING_FULL_READS,
});

/**
 * Loads an account and builds the answer in the slot. Check the request **before**, so a wrong one
 * doesn't wait. Sending isn't part of it: a slow client must not hold up the reads of others.
 * A read over the limit ends in a 503 `timeout` at once and gives up the slot (#663), or keeps it
 * while too many ended reads still run (`MAX_ENDED_READS`).
 */
export function runFullRead<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // After a timeout `reject` has already answered; what the slot ends with changes nothing.
    readSlot.run("read", () => withTimeLimit(fn, reject)).then(resolve, reject);
  });
}

const ENDED = Symbol("ended by the time limit");

/**
 * The result of `fn`. After the limit `answer` gets a 503 `timeout`, and this fails with it once the
 * slot may be handed on. A read can't be cancelled: it goes on in the background, and
 * `Promise.race` still handles how it ends. The server log gets the timeout and that late end; an
 * end within the limit is the caller's to handle.
 */
async function withTimeLimit<T>(
  fn: () => Promise<T>,
  answer: (error: ApiError) => void,
): Promise<T> {
  const started = Date.now();
  const read = fn();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof ENDED>((resolve) => {
    timer = setTimeout(() => resolve(ENDED), FULL_READ_LIMIT_MS);
  });
  let first: T | typeof ENDED;
  try {
    first = await Promise.race([read, limit]);
  } finally {
    clearTimeout(timer);
  }
  if (first !== ENDED) return first;

  const error = new ApiError(503, "timeout", "Reading your data took too long. Try again shortly.");
  answer(error);
  // Nobody waits for the log, so a failing log call must not reject it.
  logEndedRead(read, started).catch(() => {});
  await roomForEndedRead(read);
  throw error;
}

/** Ended reads that still run, and the slots kept until one of them has finished. */
let endedReads = 0;
const keptSlots: (() => void)[] = [];

/**
 * Counts an ended read until it finishes, whatever its result. Resolves at once, or above
 * `MAX_ENDED_READS` when any of the ended reads has finished: each one lets go of one slot.
 */
function roomForEndedRead(read: Promise<unknown>): Promise<void> {
  const finished = () => {
    endedReads--;
    keptSlots.shift()?.();
  };
  endedReads++;
  read.then(finished, finished);
  if (endedReads <= MAX_ENDED_READS) return Promise.resolve();
  const room = new Promise<void>((resolve) => keptSlots.push(resolve));
  try {
    console.warn("[reads] the slot is kept until an ended read finishes");
  } catch {
    // A failing log call must not reject the wait.
  }
  return room;
}

/** That a read was ended, and how it finished. Never its result: that is the user's data. */
async function logEndedRead(read: Promise<unknown>, started: number): Promise<void> {
  console.warn(`[reads] a complete read was ended after ${FULL_READ_LIMIT_MS} ms`);
  await read.then(
    () => console.warn(`[reads] an ended read finished after ${Date.now() - started} ms`),
    (error: unknown) => console.error("[reads] an ended read failed", loggableError(error)),
  );
}
