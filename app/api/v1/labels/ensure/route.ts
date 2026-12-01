import { LabelEnsureBodySchema } from "@/lib/types/api";
import { handle } from "@/server/api/handle";
import { ok, readJson } from "@/server/api/json";

/**
 * `POST /api/v1/labels/ensure` (#457): the labels for `names` in their order, creating the
 * missing ones with the next unused palette colors (the quick-add rule of #283).
 * Idempotent — a second call with the same names creates nothing.
 */
export const POST = handle({ access: "write" }, async ({ api, request }) => {
  const { names } = LabelEnsureBodySchema.parse(await readJson(request));
  return ok(await api.ensureLabels(names));
});
