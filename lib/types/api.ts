import { z } from "zod";
import { AppSettingsSchema, LabelSchema, NewLabelSchema } from "@/lib/types";

/**
 * Request bodies of `/api/v1` (#310), built from the domain schemas in `lib/types`.
 * Pure, so the client migration (#314) and the OpenAPI document (#311) share them.
 *
 * Every body schema is `.strict()`: fields the server owns (`id`, `userId`, `source`,
 * timestamps, derived state) are a 422 instead of being silently ignored.
 */

/** `PATCH /api/v1/settings` — any subset of the user's settings. */
export const SettingsPatchBodySchema = AppSettingsSchema.pick({ statsSince: true, timeZone: true })
  .partial()
  .strict();
export type SettingsPatchBody = z.infer<typeof SettingsPatchBodySchema>;

/** `POST /api/v1/labels` (#457) — name and one of the 12 palette colors. */
export const LabelCreateBodySchema = NewLabelSchema.strict();
export type LabelCreateBody = z.infer<typeof LabelCreateBodySchema>;

/** `PATCH /api/v1/labels/{id}` — rename and/or recolor. */
export const LabelPatchBodySchema = NewLabelSchema.partial().strict();
export type LabelPatchBody = z.infer<typeof LabelPatchBodySchema>;

/** Most names one `ensure` call may send (a quick-add line or an agent's label set). */
export const MAX_ENSURE_NAMES = 50;

/** `POST /api/v1/labels/ensure` — labels for these names, creating the missing ones (#283). */
export const LabelEnsureBodySchema = z
  .object({ names: z.array(LabelSchema.shape.name).min(1).max(MAX_ENSURE_NAMES) })
  .strict();
export type LabelEnsureBody = z.infer<typeof LabelEnsureBodySchema>;
