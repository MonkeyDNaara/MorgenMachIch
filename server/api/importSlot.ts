import "server-only";
import { createParallelLimiter, type ParallelLimiter } from "@/server/api/parallelLimit";

/**
 * One import at a time for the whole server (#654), backup and training data together: a parsed
 * 5 MB file stays in memory until it is written, and a few of them don't fit into the small
 * instance. Another import gets a 429 at once — waiting ones would hold their files in memory too.
 */
export const importSlot: ParallelLimiter = createParallelLimiter({ limit: 1, maxWaiting: 0 });

/**
 * Checks and writes an import file in the slot. Read the body **before**: an upload takes as
 * long as the client wants, and a slow one must not hold up the imports of others.
 */
export function runImport<T>(fn: () => Promise<T>): Promise<T> {
  return importSlot.run("import", fn);
}
