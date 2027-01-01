import { z } from "zod";
import { ApiRequestError, apiRequest } from "@/lib/api/client";
import { DashboardEntrySchema, type DashboardEntry, type Decision } from "@/lib/types/dashboard";

/** The dashboard entry reads and writes of `/api/v1` (#427; the API is #426). */

const entryPath = (id: string) => `/api/v1/dashboard/entries/${encodeURIComponent(id)}`;

/** Entries of these local days (both included), plus every open item whatever its day. */
export const listDashboardEntries = (from: string, to: string): Promise<DashboardEntry[]> =>
  apiRequest(z.array(DashboardEntrySchema), `/api/v1/dashboard?from=${from}&to=${to}`);

/** An entry gets a new id when its content changes, so a 404 means: not what the user saw. */
function asChanged(error: unknown): never {
  if (error instanceof ApiRequestError && error.status === 404) {
    throw new ApiRequestError(404, error.code, "This changed in the meantime. Take another look.");
  }
  throw error;
}

export const decideDashboardEntry = (id: string, decision: Decision): Promise<DashboardEntry> =>
  apiRequest(DashboardEntrySchema, `${entryPath(id)}/decision`, {
    method: "POST",
    body: { decision },
  }).catch(asChanged);

/** Only important items and notes can be deleted. */
export const deleteDashboardEntry = (id: string): Promise<void> =>
  apiRequest(z.undefined(), entryPath(id), { method: "DELETE" }).catch(asChanged);
