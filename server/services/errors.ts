import "server-only";
import type { ZodError } from "zod";

/**
 * Service errors (#404). Routes (#310) turn them into the error contract:
 * NotFound → 404, Validation → 422 (with the Zod issue paths), Forbidden → 403,
 * Conflict → 409, CursorTooOld → 410.
 */
export class ServiceError extends Error {
  constructor(
    readonly code: "not_found" | "validation" | "forbidden" | "conflict" | "cursor_too_old",
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** The record doesn't exist **for this user** — another user's id looks the same. */
export class NotFoundError extends ServiceError {
  constructor(entity: string, id: string) {
    super("not_found", `${entity} ${id} not found`);
  }
}

export type ValidationIssue = { path: string; message: string };

/**
 * Invalid input: from a Zod error, or from a rule Zod can't check alone
 * (e.g. a label name that already exists — #405).
 */
export class ValidationError extends ServiceError {
  readonly issues: ValidationIssue[];
  constructor(entity: string, error: ZodError | ValidationIssue[]) {
    super("validation", `Invalid ${entity}`);
    this.issues = Array.isArray(error)
      ? error
      : error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
  }
}

/** The request refers to something the user may not use (e.g. another user's label). */
export class ForbiddenError extends ServiceError {
  constructor(message: string) {
    super("forbidden", message);
  }
}

/** The request clashes with the user's current state (e.g. a limit is reached, #315). */
export class ConflictError extends ServiceError {
  constructor(message: string) {
    super("conflict", message);
  }
}

/** The changes feed can't report every deletion since this cursor any more (#412). */
export class CursorTooOldError extends ServiceError {
  constructor() {
    super("cursor_too_old", "The cursor is too old. Load the full list and start again.");
  }
}
