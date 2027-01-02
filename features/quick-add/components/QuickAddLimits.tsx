import LengthHint from "@/components/ui/LengthHint";
import { LABEL_NAME_MAX, TASK_TITLE_MAX } from "@/lib/constants/limits";

type QuickAddLimitsProps = {
  /** For the field's `aria-describedby`. */
  id: string;
  /** The title that would be saved: without the matched tokens in the bars and the palette. */
  title: string;
  newLabels: string[];
};

/** The length limits of a quick-add text, once its title or a new label name reaches one (#656). */
export default function QuickAddLimits({ id, title, newLabels }: QuickAddLimitsProps) {
  const longestLabel = newLabels.reduce((a, b) => (b.length > a.length ? b : a), "");
  if (title.length < TASK_TITLE_MAX && longestLabel.length < LABEL_NAME_MAX) return null;
  return (
    <div id={id} className="mt-1.5 flex flex-col gap-1">
      <LengthHint id={`${id}-title`} what="a title" text={title} max={TASK_TITLE_MAX} />
      <LengthHint id={`${id}-label`} what="a label name" text={longestLabel} max={LABEL_NAME_MAX} />
    </div>
  );
}
