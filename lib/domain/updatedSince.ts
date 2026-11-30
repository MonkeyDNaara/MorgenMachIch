import { z } from "zod";

/**
 * The changes feed (#456): `updatedSince` cursors for n8n and Claude. Pure, so routes,
 * services and the OpenAPI document (#311) share one rule.
 */

/**
 * The next cursor lies this far before the request started: a transaction that began
 * earlier can commit later with an older `updated_at`, the overlap returns it again.
 * Consumers upsert by id, so seeing a row twice is harmless.
 */
export const CURSOR_OVERLAP_MS = 5_000;

/** ISO 8601 with an offset or `Z` — a datetime without a zone would depend on the server. */
const UpdatedSinceSchema = z.iso.datetime({ offset: true });

/** `updatedSince` as a `Date`, or `null` when it isn't an ISO datetime with offset or `Z`. */
export function parseUpdatedSince(value: string): Date | null {
  if (!UpdatedSinceSchema.safeParse(value).success) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The cursor a feed answer hands out: the request's start time minus the overlap. */
export function changesCursor(now: Date): string {
  return new Date(now.getTime() - CURSOR_OVERLAP_MS).toISOString();
}
