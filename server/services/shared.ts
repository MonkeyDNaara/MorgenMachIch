import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { exercises, labels } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { ForbiddenError, ValidationError } from "@/server/services/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ids are `uuid` columns: anything else would make Postgres throw ("invalid input syntax
 * for type uuid") — services treat such an id like a missing record instead (#406).
 */
export function isUuid(id: string): boolean {
  return UUID.test(id);
}

/**
 * Serialises one user's writes of one kind (`scope`, e.g. "labels") inside a transaction:
 * Postgres runs transactions in parallel. Released at commit/rollback.
 */
export async function lockUserScope(tx: Database, scope: string, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${scope}:${userId}`}, 0))`);
}

/** Postgres allows 65,535 bind parameters per statement — tasks have ~16 columns. */
const CHUNK = 500;
export const chunks = <T>(rows: T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) =>
    rows.slice(i * CHUNK, (i + 1) * CHUNK),
  );

/** `lockUserScope` scope of everything that writes dashboard entries (#426). */
export const DASHBOARD_LOCK = "dashboard_entries";

/**
 * Label ids sent for a task or series (#406, #407): another user's or an unknown id is
 * refused (`ForbiddenError`), an own label that was deleted meanwhile (stale tab, second
 * device) is dropped silently. Keeps the order, drops duplicates.
 */
export async function checkLabelIds(
  tx: Database,
  userId: string,
  labelIds: string[],
): Promise<string[]> {
  const unique = [...new Set(labelIds)];
  const malformed = unique.find((id) => !isUuid(id));
  if (malformed !== undefined) throw new ForbiddenError(`Unknown label ${malformed}`);
  if (unique.length === 0) return [];
  const owned = await tx
    .select({ id: labels.id, deletedAt: labels.deletedAt })
    .from(labels)
    .where(and(eq(labels.userId, userId), inArray(labels.id, unique)));
  const byId = new Map(owned.map((label) => [label.id, label]));
  const unknown = unique.find((id) => !byId.has(id));
  if (unknown !== undefined) throw new ForbiddenError(`Unknown label ${unknown}`);
  return unique.filter((id) => byId.get(id)?.deletedAt === null);
}

/**
 * Sets and trainings may only use the user's own exercises (#507, #570). A deleted exercise is
 * allowed only where the record already used it, so an old one stays editable afterwards.
 */
export async function checkExerciseIds(
  tx: Database,
  userId: string,
  items: { exerciseId: string }[],
  options: { entity: string; path: string; alreadyUsed?: { exerciseId: string }[] },
): Promise<void> {
  const ids = [...new Set(items.map((item) => item.exerciseId))];
  if (ids.length === 0) return;
  const invalid = (id: string): never => {
    throw new ValidationError(options.entity, [
      { path: options.path, message: `Unknown exercise ${id}` },
    ]);
  };
  const malformed = ids.find((id) => !isUuid(id));
  if (malformed !== undefined) invalid(malformed);
  const owned = await tx
    .select({ id: exercises.id, deletedAt: exercises.deletedAt })
    .from(exercises)
    .where(and(eq(exercises.userId, userId), inArray(exercises.id, ids)));
  const byId = new Map(owned.map((row) => [row.id, row]));
  const alreadyUsed = new Set(options.alreadyUsed?.map((item) => item.exerciseId));
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || (row.deletedAt !== null && !alreadyUsed.has(id))) invalid(id);
  }
}
