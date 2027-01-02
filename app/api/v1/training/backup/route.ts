import { backupFileName } from "@/lib/domain/backup";
import { parseTrainingBackup, serializeTrainingBackup } from "@/lib/domain/trainingBackup";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";
import { limitAccountWrite } from "@/server/api/accountLimit";
import { handle } from "@/server/api/handle";
import { runImport } from "@/server/api/importSlot";
import { ok, readText } from "@/server/api/json";
import { readQuery } from "@/server/api/query";
import { runFullRead } from "@/server/api/readSlot";
import { getOwnerId } from "@/server/auth/isOwner";
import { requireOwner } from "@/server/auth/owner";
import { ValidationError } from "@/server/services/errors";

/**
 * `GET /api/v1/training/backup` (#636, owner only): the training data as a file, not wrapped in
 * `{ data }`. Session only: every key with `read` can load the task backup, so health data has a
 * file of its own that no key gets. Takes its turn with the other complete reads (#658).
 */
export const GET = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  readQuery(request, []);
  const now = new Date();
  const text = await runFullRead(async () =>
    serializeTrainingBackup(await api.exportTrainingData(), now),
  );
  return new Response(text, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupFileName(now, "training")}"`,
    },
  });
});

/**
 * `PUT /api/v1/training/backup` (#637, owner only): replaces all training data with the file,
 * completely or not at all; tasks and everything else stay. Up to 5 MB, and it shares the 5 calls in
 * 10 minutes with the backup import and "delete all data", and the import slot with the former (#654). Answers the counts of the restored data.
 */
export const PUT = handle({ access: "session" }, async ({ api, request }) => {
  requireOwner(getOwnerId(), api.ctx.userId);
  limitAccountWrite(api.ctx.userId);
  readQuery(request, []);
  const text = await readText(request, { maxBytes: MAX_IMPORT_BYTES });
  const counts = await runImport(async () => {
    const parsed = parseTrainingBackup(text);
    if (!parsed.ok) {
      throw new ValidationError(
        "training file",
        parsed.errors.map((message) => ({ path: "", message })),
      );
    }
    return api.importTrainingData(parsed.file.data);
  });
  return ok(counts);
});
