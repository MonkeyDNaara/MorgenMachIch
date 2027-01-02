import { LABEL_NAME_MAX, TASK_TITLE_MAX } from "@/lib/constants/limits";
import type { QuickAddResult } from "@/features/quick-add/lib/parseQuickAdd";

/** Whether the server would refuse this title or one of the new label names as too long (#656). */
export function isQuickAddTooLong({
  title,
  newLabels,
}: Pick<QuickAddResult, "title" | "newLabels">): boolean {
  return title.length > TASK_TITLE_MAX || newLabels.some((name) => name.length > LABEL_NAME_MAX);
}
