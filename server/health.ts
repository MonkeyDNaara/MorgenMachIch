import "server-only";
import { sql } from "drizzle-orm";
import journal from "@/server/db/migrations/meta/_journal.json";
import type { Database } from "@/server/db/types";

/**
 * Health check (#305). Two levels: liveness (the process answers — Render's
 * `healthCheckPath`, no database) and a deep check (`?db=1`: `select 1`
 * against Neon, then missing migrations, #607) for curl, n8n and monitoring.
 * The body never carries error text, migration names or secrets; details go to
 * the server log.
 */

/** Neon wake-up (~0.7 s) + connect (~0.25 s) measured in #304, with room to spare. */
export const DB_CHECK_TIMEOUT_MS = 5_000;
/** How long a result, good or bad, answers further deep checks (#609). */
export const DB_CHECK_REUSE_MS = 10_000;

export type DbHealth =
  | { status: "ok"; latencyMs: number }
  | { status: "unavailable" }
  | { status: "migrations_missing" };

export type HealthBody = {
  status: "ok" | "unavailable";
  version: string;
  commit: string | null;
  db?: DbHealth;
};

/**
 * Runs `select 1` and looks for missing migrations, both within one timeout.
 * `latencyMs` is the `select 1` alone. Takes a getter so a missing or invalid
 * `DATABASE_URL` (thrown by `getServerEnv()` on first use) counts as
 * "unavailable" instead of crashing the route. The timeout only ends the waiting, not the
 * query, so `onQuery` gets every started query (#609).
 */
export async function checkDatabase(
  getDatabase: () => Database,
  timeoutMs = DB_CHECK_TIMEOUT_MS,
  now: () => number = () => performance.now(),
  onQuery: (query: Promise<unknown>) => void = () => {},
): Promise<DbHealth> {
  const started = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    const db = getDatabase();
    // Drizzle runs a query again on every `then`; the async function makes it one real promise.
    const ping = (async () => void (await db.execute(sql`select 1`)))();
    onQuery(ping);
    await Promise.race([ping, timeout]);
    const latencyMs = Math.round(now() - started);
    const migrations = findMissingMigrations(db);
    onQuery(migrations);
    const missing = await Promise.race([migrations, timeout]);
    if (missing.length > 0) {
      console.error("[health] missing migrations:", missing.join(", "));
      return { status: "migrations_missing" };
    }
    return { status: "ok", latencyMs };
  } catch (error) {
    // Drizzle wraps driver errors ("Failed query: select 1"); the cause says why.
    console.error("[health] database check failed:", describeError(error));
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The deep check for a public route (#609): at most one check, and so one pool connection, at a
 * time. Parallel requests share it and its result is reused for `DB_CHECK_REUSE_MS`. While a
 * timed-out query is still running, the answer stays "unavailable" and no new query starts.
 */
export function createDatabaseCheck(
  getDatabase: () => Database,
  {
    timeoutMs = DB_CHECK_TIMEOUT_MS,
    now = () => performance.now(),
  }: { timeoutMs?: number; now?: () => number } = {},
): () => Promise<DbHealth> {
  let latest: Promise<DbHealth> | null = null;
  let busy = false;
  let reuseUntil = 0;

  async function run(): Promise<DbHealth> {
    let query: Promise<unknown> = Promise.resolve();
    const result = await checkDatabase(getDatabase, timeoutMs, now, (started) => (query = started));
    reuseUntil = now() + DB_CHECK_REUSE_MS;
    const release = () => {
      busy = false;
    };
    // Usually ended already; after a timeout this waits for the query that still holds a connection.
    query.then(release, release);
    return result;
  }

  return () => {
    if (latest && (busy || now() < reuseUntil)) return latest;
    busy = true;
    latest = run();
    return latest;
  };
}

/**
 * Names of the migrations in our journal that are newer than the newest one Drizzle recorded
 * — the same comparison `db:migrate` uses. A database ahead of the code misses none.
 * Throws when the records can't be read, so that never looks like "ok".
 */
async function findMissingMigrations(db: Database): Promise<string[]> {
  const [{ newest }] = await db
    // postgres.js returns a bigint as a string; no records at all → null.
    .select({ newest: sql<number | null>`max(created_at)`.mapWith(Number) })
    .from(sql`drizzle.__drizzle_migrations`);
  return journal.entries.filter(({ when }) => when > (newest ?? 0)).map(({ tag }) => tag);
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
}

/** First 7 characters of a git SHA (Render's `RENDER_GIT_COMMIT`), or null. */
export function shortCommit(value: string | undefined): string | null {
  const sha = value?.trim().toLowerCase();
  return sha && /^[0-9a-f]{7,40}$/.test(sha) ? sha.slice(0, 7) : null;
}

/** The response body; `db` only when the deep check ran. */
export function buildHealthBody(input: {
  version: string;
  commit: string | null;
  db?: DbHealth;
}): HealthBody {
  const { version, commit, db } = input;
  return {
    status: db && db.status !== "ok" ? "unavailable" : "ok",
    version,
    commit,
    ...(db ? { db } : {}),
  };
}

/** 200 when healthy, 503 when the deep check found the database unavailable or behind the code. */
export function healthHttpStatus(body: HealthBody): 200 | 503 {
  return body.status === "ok" ? 200 : 503;
}
