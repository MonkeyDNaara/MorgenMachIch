import "server-only";
import { ApiError } from "@/server/api/errors";

/** `Retry-After` of a refused request; waiting ones normally finish well within a second. */
const RETRY_AFTER_SEC = 1;

export type ParallelLimiter = {
  /** Runs `fn` once `key` has a free slot; 429 `rate_limited` when too many wait already. */
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /**
   * Takes a slot like `run`, for work that goes on after a function has returned (#665). The result
   * gives it back; calling it again does nothing.
   */
  acquire(key: string): Promise<() => void>;
  /** Keys with running requests (for tests: none may be left behind). */
  size(): number;
};

/**
 * Limits how many requests of one key run at the same time (#609). The rest waits here, in the
 * order it arrived and without a database connection, so one user can't fill the pool that all
 * users share. In memory like the rate limiter: one Render instance serves the app.
 */
export function createParallelLimiter({
  limit,
  maxWaiting,
}: {
  limit: number;
  maxWaiting: number;
}): ParallelLimiter {
  const queues = new Map<string, { running: number; waiting: (() => void)[] }>();

  async function acquire(key: string): Promise<() => void> {
    const queue = queues.get(key) ?? { running: 0, waiting: [] };
    queues.set(key, queue);
    if (queue.running < limit) {
      queue.running++;
    } else if (queue.waiting.length < maxWaiting) {
      // Resolved by a request that ends and hands over its slot, so `running` stays the same.
      await new Promise<void>((resolve) => queue.waiting.push(resolve));
    } else {
      throw new ApiError(
        429,
        "rate_limited",
        "Too many requests at the same time. Try again shortly.",
        { "Retry-After": String(RETRY_AFTER_SEC) },
      );
    }
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const next = queue.waiting.shift();
      if (next) next();
      else if (--queue.running === 0) queues.delete(key);
    };
  }

  return {
    acquire,
    async run(key, fn) {
      const release = await acquire(key);
      try {
        return await fn();
      } finally {
        release();
      }
    },
    size: () => queues.size,
  };
}
