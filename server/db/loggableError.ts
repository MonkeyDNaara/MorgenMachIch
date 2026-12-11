import { DrizzleQueryError } from "drizzle-orm";

/**
 * What a failed database query may write to the server log (#531, finding F3 of #515).
 *
 * Drizzle's `DrizzleQueryError` puts the query's `params` into its message, and a Postgres
 * error carries values in `detail` ("Key (name)=(Leg day) already exists") and often in its
 * message (`invalid input syntax for type uuid: "…"`). Logged whole, they put the user's data
 * — workout notes, task titles, key hashes — into the hosting logs.
 *
 * Kept: the SQL with its `$1` placeholders, the error names, the SQLSTATE code, the routine,
 * schema, table, column and constraint names, and the message with every quoted part masked.
 * Never kept: `params`, `detail`, `where`, `hint` or the stack of the query error.
 * Any other error is returned unchanged.
 */
export type LoggableQueryError = {
  name: string;
  query?: string;
  message: string;
  code?: string;
  routine?: string;
  schema?: string;
  table?: string;
  column?: string;
  constraint?: string;
  cause?: LoggableQueryError;
};

/** `"anything"` → `"…"`: values and identifiers alike, so no value slips through. */
export function maskQuoted(message: string): string {
  return message.replace(/"[^"]*"/g, '"…"');
}

const DATABASE_FIELDS = [
  ["code", "code"],
  ["routine", "routine"],
  ["schema", "schema_name"],
  ["table", "table_name"],
  ["column", "column_name"],
  ["constraint", "constraint_name"],
] as const;

/** A Postgres (or connection) error: name, masked message and the structural fields. */
function describeCause(cause: Error): LoggableQueryError {
  const fields = cause as unknown as Record<string, unknown>;
  const described: LoggableQueryError = { name: cause.name, message: maskQuoted(cause.message) };
  for (const [key, field] of DATABASE_FIELDS) {
    if (typeof fields[field] === "string") described[key] = fields[field];
  }
  return described;
}

/** True for a postgres.js `PostgresError` that wasn't wrapped by Drizzle. */
function isPostgresError(error: Error): boolean {
  return error.name === "PostgresError";
}

export function loggableError(error: unknown): unknown {
  if (error instanceof DrizzleQueryError) {
    return {
      // Drizzle doesn't set `name` (it stays "Error"), so it is named here.
      name: "DrizzleQueryError",
      query: error.query,
      message: "Failed query",
      ...(error.cause instanceof Error ? { cause: describeCause(error.cause) } : {}),
    } satisfies LoggableQueryError;
  }
  if (error instanceof Error && isPostgresError(error)) return describeCause(error);
  return error;
}
