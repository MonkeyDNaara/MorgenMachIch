import "server-only";
import { after } from "next/server";
import { loggableError } from "@/server/db/loggableError";
import type { Database } from "@/server/db/types";
import { purgeDeleted } from "@/server/services/purge";

/** The UTC day of this server's last run; a restart may run it again, which is harmless. */
let lastRun: string | null = null;

/** After a failed run the next one waits this long, so an outage doesn't start one per request. */
const RETRY_MS = 10 * 60_000;
let retryAt = 0;

/** One run: counts in the log, never content. A failure is only logged; returns if it worked. */
async function runPurge(db: Database, now: Date): Promise<boolean> {
  try {
    const counts = await purgeDeleted(db, now);
    console.info("Purged rows deleted more than 30 days ago", counts);
    return true;
  } catch (error) {
    console.error("Purging deleted rows failed", loggableError(error));
    return false;
  }
}

/**
 * Purges deleted rows of all accounts once a day (#412), after the answer of the request that
 * calls it was sent. No scheduled job: the app's daily visits are the clock (decision of #412).
 * After a failure the first call at least 10 minutes later tries again.
 */
export function schedulePurge(db: Database, now: Date = new Date()): void {
  const day = now.toISOString().slice(0, 10);
  if (lastRun === day || now.getTime() < retryAt) return;
  lastRun = day;
  after(async () => {
    if (await runPurge(db, now)) return;
    lastRun = null;
    retryAt = now.getTime() + RETRY_MS;
  });
}
