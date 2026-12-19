import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { LabelSchema, type Label } from "@/lib/types";

/** The label writes of `/api/v1` (#550: the quick-add `#tags`; the rest in #552). */

const EnsuredSchema = z.object({ labels: z.array(LabelSchema), created: z.array(LabelSchema) });

/**
 * The labels for `names` in their order, creating the missing ones (#283). Idempotent: a
 * second call with the same names creates nothing.
 */
export const ensureLabels = (names: string[]): Promise<{ labels: Label[]; created: Label[] }> =>
  apiRequest(EnsuredSchema, "/api/v1/labels/ensure", { method: "POST", body: { names } });
