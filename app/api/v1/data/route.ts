import { DataDeleteQuerySchema } from "@/lib/types/api";
import { limitAccountWrite } from "@/server/api/accountLimit";
import { handle } from "@/server/api/handle";
import { noContent, ok } from "@/server/api/json";
import { readQuery } from "@/server/api/query";

/** `GET /api/v1/data` (#460): how many tasks, series and labels the user has (live rows). */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  readQuery(request, []);
  return ok(await api.getDataCounts());
});

/**
 * `DELETE /api/v1/data?confirm=delete-all-data`: deletes every task, series and label for
 * good (#226) — the saved time zone stays. Without the exact confirm value: 422. Session
 * only (`delete`).
 */
export const DELETE = handle({ access: "delete" }, async ({ api, request }) => {
  limitAccountWrite(api.ctx.userId);
  DataDeleteQuerySchema.parse(readQuery(request, ["confirm"]));
  await api.deleteAllData();
  return noContent();
});
