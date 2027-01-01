import "server-only";
import { apiKeyServices } from "@/server/services/apiKeys";
import { backupServices } from "@/server/services/backup";
import type { ServiceContext } from "@/server/services/context";
import { dashboardServices } from "@/server/services/dashboard";
import { exerciseServices } from "@/server/services/exercises";
import { labelServices } from "@/server/services/labels";
import { occurrenceServices } from "@/server/services/occurrences";
import { seriesServices } from "@/server/services/series";
import { settingsServices } from "@/server/services/settings";
import { taskServices } from "@/server/services/tasks";
import { trainingBackupServices } from "@/server/services/trainingBackup";
import { trainingServices } from "@/server/services/trainings";
import { workoutServices } from "@/server/services/workouts";

export type { DataCounts } from "@/server/services/backup";
export type { RecordSource, ServiceContext } from "@/server/services/context";
export type { ExercisePatch } from "@/server/services/exercises";
export type { LabelPatch } from "@/server/services/labels";
export type { TaskSeriesPatch } from "@/server/services/series";
export type { SettingsPatch } from "@/server/services/settings";
export type { TaskPatch } from "@/server/services/tasks";
export type { WorkoutFilter } from "@/server/services/workouts";

/**
 * The server-side service layer (#308): one object per request, with the function names
 * and arguments of the former browser store `lib/db`, scoped to `ctx.userId`. Usage in a route (#310):
 *
 *   const s = services({ db: getDb(), userId: session.user.id, source: "ui" });
 *   const tasks = await s.getTasks();
 *
 * Labels and settings (#405), tasks (#406), occurrences (#312), series (#407), backup (#408),
 * exercises (#432), workouts (#507), trainings (#570), training export (#636), API keys (#315),
 * dashboard entries (#426).
 */
export function services(ctx: ServiceContext) {
  return {
    ctx,
    ...labelServices(ctx),
    ...settingsServices(ctx),
    ...taskServices(ctx),
    ...occurrenceServices(ctx),
    ...seriesServices(ctx),
    ...backupServices(ctx),
    ...exerciseServices(ctx),
    ...workoutServices(ctx),
    ...trainingServices(ctx),
    ...trainingBackupServices(ctx),
    ...apiKeyServices(ctx),
    ...dashboardServices(ctx),
  };
}

export type Services = ReturnType<typeof services>;
