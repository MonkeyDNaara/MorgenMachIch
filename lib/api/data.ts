import { z } from "zod";
import { ACCOUNT_TIMEOUT_MS, apiDownload, apiRequest } from "@/lib/api/client";
import { AppSettingsSchema, type AppSettings } from "@/lib/types";
import type { SettingsPatchBody } from "@/lib/types/api";

/**
 * The account-wide calls of `/api/v1` (#553): counts, backup export / import, delete all and
 * the settings write. Import and delete-all replace or erase the whole account, so callers
 * reset the query cache afterwards.
 */

export const DataCountsSchema = z.object({
  tasks: z.number().int(),
  taskSeries: z.number().int(),
  labels: z.number().int(),
  /** Dashboard entries a backup holds, and suggestions / waiting items (#426). */
  dashboardEntries: z.number().int(),
  dashboardItems: z.number().int(),
  /** Training data, only for the owner (#597). */
  trainings: z.number().int().optional(),
  workouts: z.number().int().optional(),
  exercises: z.number().int().optional(),
});
export type DataCounts = z.infer<typeof DataCountsSchema>;

export const getDataCounts = (fetchImpl?: typeof fetch): Promise<DataCounts> =>
  apiRequest(DataCountsSchema, "/api/v1/data", { fetchImpl });

/** The account as a backup file (text + the server's file name). */
export const downloadBackup = () => apiDownload("/api/v1/backup");

/** The owner's training data as a file of its own (#636). */
export const downloadTrainingBackup = () => apiDownload("/api/v1/training/backup");

/** Replaces all tasks, series and labels with `backup` (the file's JSON); answers the counts. */
export const importBackup = (backup: unknown): Promise<DataCounts> =>
  apiRequest(DataCountsSchema, "/api/v1/backup", {
    method: "PUT",
    body: backup,
    timeoutMs: ACCOUNT_TIMEOUT_MS,
  });

const TrainingCountsSchema = z.object({
  trainings: z.number().int(),
  workouts: z.number().int(),
  exercises: z.number().int(),
});
export type TrainingCounts = z.infer<typeof TrainingCountsSchema>;

/** Replaces all training data with the file's JSON (#637); answers the counts. */
export const importTrainingBackup = (file: unknown): Promise<TrainingCounts> =>
  apiRequest(TrainingCountsSchema, "/api/v1/training/backup", {
    method: "PUT",
    body: file,
    timeoutMs: ACCOUNT_TIMEOUT_MS,
  });

export const deleteAllData = (): Promise<void> =>
  apiRequest(z.undefined(), "/api/v1/data?confirm=delete-all-data", {
    method: "DELETE",
    timeoutMs: ACCOUNT_TIMEOUT_MS,
  });

export const patchSettings = (body: SettingsPatchBody): Promise<AppSettings> =>
  apiRequest(AppSettingsSchema, "/api/v1/settings", { method: "PATCH", body });
