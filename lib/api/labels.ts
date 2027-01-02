import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { withoutControlCharacters } from "@/lib/domain/controlCharacters";
import { LabelSchema, type Label } from "@/lib/types";
import type { LabelCreateBody, LabelPatchBody } from "@/lib/types/api";

/**
 * The label writes of `/api/v1` (#550: the quick-add `#tags`; #552: the labels page). Control
 * characters are removed from the names, because the server refuses them (#665).
 */

const labelPath = (id: string) => `/api/v1/labels/${encodeURIComponent(id)}`;

/** Creates a label; a name that already exists (any case) is a `422`. */
export const createLabel = (body: LabelCreateBody): Promise<Label> =>
  apiRequest(LabelSchema, "/api/v1/labels", {
    method: "POST",
    body: withoutControlCharacters(body),
  });

/** Renames and / or recolours the label. */
export const patchLabel = (id: string, body: LabelPatchBody): Promise<Label> =>
  apiRequest(LabelSchema, labelPath(id), { method: "PATCH", body: withoutControlCharacters(body) });

/** Deletes the label; the server also takes it off every task and series. */
export const deleteLabel = (id: string): Promise<void> =>
  apiRequest(z.undefined(), labelPath(id), { method: "DELETE" });

/** How many tasks carry the label (shown before deleting it). */
export const getLabelUsage = (id: string): Promise<number> =>
  apiRequest(z.object({ taskCount: z.number() }), `${labelPath(id)}/usage`).then(
    ({ taskCount }) => taskCount,
  );

const EnsuredSchema = z.object({ labels: z.array(LabelSchema), created: z.array(LabelSchema) });

/**
 * The labels for `names` in their order, creating the missing ones (#283). Idempotent: a
 * second call with the same names creates nothing.
 */
export const ensureLabels = (names: string[]): Promise<{ labels: Label[]; created: Label[] }> =>
  apiRequest(EnsuredSchema, "/api/v1/labels/ensure", {
    method: "POST",
    body: withoutControlCharacters({ names }),
  });
