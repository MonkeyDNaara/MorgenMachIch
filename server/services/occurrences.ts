import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { localDayIn, planOccurrences } from "@/lib/domain/occurrencePlan";
import { TaskSeriesSchema, type TaskSeries } from "@/lib/types";
import {
  appSettings,
  labels,
  seriesLabels,
  subtasks,
  taskLabels,
  taskSeries,
  tasks,
} from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import {
  accountRoom,
  lockAccount,
  occurrenceSize,
  type AccountRoom,
} from "@/server/services/accountRoom";
import type { ServiceContext } from "@/server/services/context";
import { keysBetween } from "@/lib/domain/orderKey";
import { notesOrNull, parseRows, rowToSeries } from "@/server/services/mappers";
import { trimDeleted } from "@/server/services/trimDeleted";

/**
 * Server-side occurrence generation (#312) — replaces the browser's `OccurrenceSync`, so a
 * series created through the API gets its tasks without the app being open, and two
 * devices can't create duplicates.
 *
 * Runs after every series write (#407) and lazily before `getTasks`, at most once per
 * local day (`app_settings.occurrences_generated_on`). That GET may write is deliberate:
 * occurrences are derived data, and the insert is idempotent.
 */
export function occurrenceServices(ctx: ServiceContext) {
  const { db, userId, source } = ctx;

  async function readSettings(tx: Database) {
    const [row] = await tx.select().from(appSettings).where(eq(appSettings.userId, userId));
    return row;
  }

  /**
   * Inserts the series' missing occurrences through the horizon. The unique index
   * `(series_id, occurrence_date)` + `on conflict do nothing` makes parallel runs safe, and
   * keeps a deleted occurrence (its row is a tombstone) from coming back. Subtasks from the
   * template and the series' labels are written only for rows that were really inserted.
   * In a full account only the next ones that fit are created (#657); the next day tries again.
   * Returns how many occurrences were created.
   */
  async function topUpSeries(
    tx: Database,
    series: TaskSeries,
    timeZone: string,
    now: Date,
    room: AccountRoom,
  ): Promise<number> {
    if (!series.active) return 0;
    let planned = planOccurrences(series, timeZone, now);
    const size = occurrenceSize(series);
    const places = room.howMany(size);
    if (planned.length > places) {
      // Most of them usually exist already, so only the missing ones need a place.
      const existing = await tx
        .select({ day: tasks.occurrenceDate })
        .from(tasks)
        .where(
          and(
            eq(tasks.seriesId, series.id),
            inArray(
              tasks.occurrenceDate,
              planned.map((o) => o.occurrenceDate),
            ),
          ),
        );
      const days = new Set(existing.map(({ day }) => day));
      planned = planned.filter((o) => !days.has(o.occurrenceDate)).slice(0, places);
    }
    if (planned.length === 0) return 0;

    // App clock, like every other `updated_at` the changes feed (#456) compares against.
    const stamp = new Date();
    const inserted = await tx
      .insert(tasks)
      .values(
        planned.map(({ occurrenceDate, dueDate }) => ({
          id: crypto.randomUUID(),
          userId,
          seriesId: series.id,
          title: series.title,
          notes: notesOrNull(series.notes),
          priority: series.priority,
          dueDate: new Date(dueDate),
          allDay: series.allDay,
          occurrenceDate,
          source,
          createdAt: stamp,
          updatedAt: stamp,
        })),
      )
      .onConflictDoNothing({ target: [tasks.seriesId, tasks.occurrenceDate] })
      .returning({ id: tasks.id });
    if (inserted.length === 0) return 0;
    room.add(size, inserted.length);

    if (series.subtaskTemplate.length > 0) {
      const keys = keysBetween(null, null, series.subtaskTemplate.length);
      await tx.insert(subtasks).values(
        inserted.flatMap(({ id: taskId }) =>
          series.subtaskTemplate.map((template, index) => ({
            id: crypto.randomUUID(),
            taskId,
            userId,
            title: template.title,
            done: false,
            sortOrder: keys[index],
          })),
        ),
      );
    }
    if (series.labelIds.length > 0) {
      await tx
        .insert(taskLabels)
        .values(
          inserted.flatMap(({ id: taskId }) =>
            series.labelIds.map((labelId) => ({ taskId, labelId })),
          ),
        );
    }
    return inserted.length;
  }

  const isDoneFor = (settings: typeof appSettings.$inferSelect, now: Date) =>
    settings.occurrencesGeneratedOn === localDayIn(settings.timeZone, now);

  /**
   * Tops up every active series of the user and remembers the local day. Without a
   * settings row there is no time zone yet — nothing to do (the browser saves it right
   * after sign-in, #309). With `oncePerDay` it does nothing if the day is already done.
   */
  async function topUpAll(now: Date, { oncePerDay }: { oncePerDay: boolean }): Promise<number> {
    return db.transaction(async (tx) => {
      // Before the settings are read: a run that held the lock may have just finished the day.
      await lockAccount(tx, userId);
      const settings = await readSettings(tx);
      if (!settings) return 0;
      if (oncePerDay && isDoneFor(settings, now)) return 0;
      const room = await accountRoom(tx, userId);
      const rows = await tx
        .select()
        .from(taskSeries)
        .where(
          and(
            eq(taskSeries.userId, userId),
            isNull(taskSeries.deletedAt),
            eq(taskSeries.active, true),
          ),
        );
      // Links to a deleted label can be left over; new tasks must not get them (#612).
      const links = await tx
        .select({ seriesId: seriesLabels.seriesId, labelId: seriesLabels.labelId })
        .from(seriesLabels)
        .innerJoin(taskSeries, eq(taskSeries.id, seriesLabels.seriesId))
        .innerJoin(labels, and(eq(labels.id, seriesLabels.labelId), isNull(labels.deletedAt)))
        .where(eq(taskSeries.userId, userId));
      const allSeries = parseRows(
        TaskSeriesSchema,
        "series",
        rows.map((row) =>
          rowToSeries(
            row,
            links.filter((link) => link.seriesId === row.id).map((link) => link.labelId),
          ),
        ),
      );

      let created = 0;
      for (const series of allSeries) {
        created += await topUpSeries(tx, series, settings.timeZone, now, room);
      }
      await tx
        .update(appSettings)
        .set({ occurrencesGeneratedOn: localDayIn(settings.timeZone, now) })
        .where(eq(appSettings.userId, userId));
      if (room.grew) await trimDeleted(tx, userId, now);
      return created;
    });
  }

  /** Generates in any case, also when the day is already done (e.g. after an import). */
  const generateOccurrences = (now: Date = new Date()) => topUpAll(now, { oncePerDay: false });

  /**
   * The lazy trigger: generates at most once per local day of the user. Most calls end at the
   * first check, without a transaction; parallel ones on a new day are checked again in it.
   */
  async function ensureOccurrences(now: Date = new Date()): Promise<void> {
    const settings = await readSettings(db);
    if (!settings) return;
    if (isDoneFor(settings, now)) return;
    await topUpAll(now, { oncePerDay: true });
  }

  return { topUpSeries, generateOccurrences, ensureOccurrences };
}
