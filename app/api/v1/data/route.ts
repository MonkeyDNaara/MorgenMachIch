import { DataDeleteQuerySchema } from "@/lib/types/api";
import { limitAccountWrite } from "@/server/api/accountLimit";
import { handle } from "@/server/api/handle";
import { noContent, ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { isOwnerId } from "@/server/auth/owner";

/**
 * `GET /api/v1/data` (#460): how many tasks, series, labels and dashboard entries the
 * user has (live rows). The
 * owner's session also gets the training counts (#597); a `read` key never does, because
 * training data needs `health:read`.
 */
export const GET = handle({ access: "read" }, async ({ api, request, credential }) => {
  readQuery(request, []);
  const counts = await api.getDataCounts();
  const withTraining = credential.kind === "session" && isOwnerId(getOwnerId(), api.ctx.userId);
  return ok(withTraining ? { ...counts, ...(await api.getTrainingCounts()) } : counts);
});

/**
 * `DELETE /api/v1/data?confirm=delete-all-data`: deletes every task, series, label and
 * dashboard entry and all training data for good (#226, #597) — the saved time zone stays. Without the exact confirm value: 422. Session
 * only (`delete`).
 */
export const DELETE = handle({ access: "delete" }, async ({ api, request }) => {
  limitAccountWrite(api.ctx.userId);
  DataDeleteQuerySchema.parse(readQuery(request, ["confirm"]));
  await api.deleteAllData();
  return noContent();
});
