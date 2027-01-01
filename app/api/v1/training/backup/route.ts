import { backupFileName } from "@/lib/domain/backup";
import { serializeTrainingBackup } from "@/lib/domain/trainingBackup";
import { handle } from "@/server/api/handle";
import { readQuery } from "@/server/api/query";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";

/**
 * `GET /api/v1/training/backup` (#636, owner only): the training data as a file, not wrapped in
 * `{ data }`. Session only: every key with `read` can load the task backup, so health data has a
 * file of its own that no key gets.
 */
export const GET = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const now = new Date();
  const text = serializeTrainingBackup(await api.exportTrainingData(), now);
  return new Response(text, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupFileName(now, "training")}"`,
    },
  });
});
