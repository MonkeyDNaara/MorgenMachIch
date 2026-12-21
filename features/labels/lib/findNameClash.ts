import { normalizeLabelName } from "@/lib/domain/labelNames";
import type { Label } from "@/lib/types";

/**
 * The label whose name `name` would duplicate — matched the way the server does (#202:
 * "Deep work" = "deep-work"), ignoring the label being renamed. Lets the labels page say why
 * before the server answers with a bare `422` (#552).
 */
export function findNameClash(labels: Label[], name: string, exceptId?: string): Label | null {
  const key = normalizeLabelName(name);
  return (
    labels.find((label) => label.id !== exceptId && normalizeLabelName(label.name) === key) ?? null
  );
}
