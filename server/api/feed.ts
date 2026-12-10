import "server-only";
import { ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import type { Changes } from "@/server/services/changes";
import { ValidationError } from "@/server/services/errors";

const FEED_PARAMS = ["updatedSince", "limit", "after"] as const;

/**
 * The query of a list route with a changes feed (#456, paged since #315): `updatedSince`,
 * `limit`, `after` plus the route's own parameters. `limit` and `after` only page the feed,
 * so without `updatedSince` they are a 422 rather than silently ignored.
 */
export function readFeedQuery<K extends string>(request: Request, extra: readonly K[] = []) {
  const query = readQuery(request, [...FEED_PARAMS, ...extra]);
  const stray = (["limit", "after"] as const).filter((name) => query[name] !== undefined);
  if (query.updatedSince === undefined && stray.length > 0) {
    throw new ValidationError(
      "query",
      stray.map((path) => ({ path, message: "Only together with updatedSince" })),
    );
  }
  return query;
}

/** `200 { data: { items, deleted }, meta: { cursor, hasMore, next? } }`. */
export function feedOk<T>({ items, deleted, cursor, hasMore, next }: Changes<T>): Response {
  return ok({ items, deleted }, next === null ? { cursor, hasMore } : { cursor, hasMore, next });
}
