import { ApiRequestError } from "@/lib/api/client";

export type AccountWriteError = { message: string; details: string[] };

/**
 * A readable message for a failed export, import or delete-all (#553, #554). No connection, a file the
 * server refused (413 / 422, with one line per problem), an expired session or missing right
 * (401 / 403) and the shared rate limit (429, #544) keep the API's own message; anything else gets `fallback`, since the server says no more.
 */
export function describeAccountWriteError(error: unknown, fallback: string): AccountWriteError {
  if (!(error instanceof ApiRequestError)) return { message: fallback, details: [] };
  if (error.status === 422) {
    return error.details.length > 0
      ? { message: "The server refused this file:", details: error.details }
      : { message: error.message, details: [] };
  }
  if ([0, 401, 403, 413, 429].includes(error.status)) {
    return { message: error.message, details: [] };
  }
  return { message: fallback, details: [] };
}

/** "4.2 MB" — the size of a file in the import messages. */
export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}
