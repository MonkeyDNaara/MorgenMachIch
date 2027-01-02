import { backupFileName, buildBackup, parseBackup, serializeBackup } from "@/lib/domain/backup";
import { limitAccountWrite } from "@/server/api/accountLimit";
import { handle } from "@/server/api/handle";
import { runImport } from "@/server/api/importSlot";
import { ok, readText } from "@/server/api/json";
import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";
import { readQuery } from "@/server/api/query";
import { runFullRead } from "@/server/api/readSlot";
import { ValidationError } from "@/server/services/errors";

/**
 * `GET /api/v1/backup` (#460): the whole account as a backup file — the raw envelope
 * (format v4), not wrapped in `{ data }`, as a download. `curl … > file` and `PUT` round-trip.
 * One complete read runs at a time on the whole server (#658).
 */
export const GET = handle({ access: "read" }, async ({ api, request }) => {
  readQuery(request, []);
  const now = new Date();
  const text = await runFullRead(async () =>
    serializeBackup(buildBackup(await api.exportAll(), now)),
  );
  return new Response(text, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupFileName(now)}"`,
    },
  });
});

/**
 * `PUT /api/v1/backup`: replaces all tasks, series and labels with the file (idempotent),
 * atomically — a broken file leaves the account as it was. 422 lists one problem per
 * message like the import preview; up to 5 MB, 5 imports / deletes per user in 10 minutes
 * (#544), one import at a time on the whole server (#654). Session only (`delete`): a key never restores or wipes an account. Answers the
 * counts afterwards.
 */
export const PUT = handle({ access: "delete" }, async ({ api, request }) => {
  limitAccountWrite(api.ctx.userId);
  readQuery(request, []);
  const text = await readText(request, { maxBytes: MAX_IMPORT_BYTES });
  await runImport(async () => {
    const parsed = parseBackup(text);
    if (!parsed.ok) {
      throw new ValidationError(
        "backup",
        parsed.errors.map((message) => ({ path: "", message })),
      );
    }
    await api.importAll(parsed.backup.data);
  });
  return ok(await api.getDataCounts());
});
