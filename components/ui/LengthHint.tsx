import { atMostCharacters } from "@/lib/constants/limits";

type LengthHintProps = {
  /** For the field's `aria-describedby`. */
  id?: string;
  /** What the limit is for, e.g. "a title". */
  what: string;
  text: string;
  max: number;
};

/**
 * Shows the limit of a text field once its text reaches it (#656). The fields have no `maxLength`:
 * that cuts a pasted text off without a word. Here it stays, and the form refuses to save it.
 */
export default function LengthHint({ id, what, text, max }: LengthHintProps) {
  if (text.length < max) return null;
  const tooLong = text.length > max;
  return (
    <p
      id={id}
      role={tooLong ? "alert" : "status"}
      className={`text-xs ${tooLong ? "text-error" : "text-subtle"}`}
    >
      {atMostCharacters(max)} for {what}
      {/* Changes with every key, so it isn't read out. */}
      <span aria-hidden> · now {text.length}</span>
    </p>
  );
}
