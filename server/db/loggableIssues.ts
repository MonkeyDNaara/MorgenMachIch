import type { ZodError } from "zod";

/**
 * What a stored row that fails validation may write to the server log (#603).
 *
 * Kept: the path and code of every Zod issue. Never kept: the row, the message and the
 * issue's other fields (e.g. unknown keys), because they can contain the user's content.
 */
export type LoggableIssue = { path: string; code: string };

export function loggableIssues(error: ZodError): LoggableIssue[] {
  return error.issues.map(({ path, code }) => ({ path: path.join("."), code }));
}
