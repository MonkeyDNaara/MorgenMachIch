import "server-only";
import { after } from "next/server";
import { loggableError } from "@/server/db/loggableError";
import type { Database } from "@/server/db/types";
import { purgeDeleted } from "@/server/services/purge";

/** The UTC day of this server's last run; a restart may run it again, which is harmless. */
let lastRun: string | null = null;

/** One run: counts in the log, never content. A failure is only logged (next try tomorrow). */
export async function runPurge(db: Database, now: Date = new Date()): Promise<void> {
  try {
    const counts = await purgeDeleted(db, now);
    console.info("Purged rows deleted more than 30 days ago", counts);
  } catch (error) {
    console.error("Purging deleted rows failed", loggableError(error));
  }
}

/**
 * Purges deleted rows of all accounts once a day (#412), after the answer of the request that
 * calls it was sent. No scheduled job: the app's daily visits are the clock (decision of #412).
 */
export function schedulePurge(db: Database, now: Date = new Date()): void {
  const day = now.toISOString().slice(0, 10);
  if (lastRun === day) return;
  lastRun = day;
  after(() => runPurge(db, now));
}
