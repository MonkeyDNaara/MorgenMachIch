"use client";

import { useState } from "react";

type NumberFieldProps = {
  label: string;
  value: number | null;
  parse: (text: string) => number | null | undefined;
  format?: (value: number) => string;
  onCommit: (value: number | null) => void;
  /** `numeric` for reps, `decimal` for weights: the matching phone keyboard. */
  inputMode: "numeric" | "decimal";
  /**
   * For a form with a Save button (#572), e.g. "1 to 100": an invalid text stays when the field
   * is left, so the form can refuse it by `data-limits` instead of saving an older number.
   */
  limits?: string;
  placeholder?: string;
  /** Commits when the field is left or on Enter, not on every key. */
  commitOnBlur?: boolean;
  /** Left with a value that is not valid. */
  onInvalid?: () => void;
  className?: string;
};

/**
 * A number input for the session rows (#433): 44 px high and 16 px text (no zoom on iPhone),
 * the phone's number keyboard, and the text stays as typed while it is not a valid number
 * yet ("14," on the way to "14,5"). Valid values are committed at once (autosave), or with
 * `commitOnBlur` when the field is left or Enter is pressed: for a value where a beginning does
 * harm, such as the "1" of "12" rounds (#573). `onInvalid` then says why a value was not taken.
 */
export default function NumberField({
  label,
  value,
  parse,
  format = String,
  onCommit,
  inputMode,
  limits,
  placeholder,
  commitOnBlur = false,
  onInvalid,
  className = "",
}: NumberFieldProps) {
  const shown = value === null ? "" : format(value);
  const [text, setText] = useState(shown);
  const [synced, setSynced] = useState(shown);
  if (shown !== synced) {
    // Changed from outside (another round, a reload): follow it.
    setSynced(shown);
    setText(shown);
  }
  const invalid = parse(text) === undefined;

  function commit(next: string) {
    const parsed = parse(next);
    if (parsed === undefined) return;
    setSynced(parsed === null ? "" : format(parsed));
    onCommit(parsed);
  }

  /** The user is done with the field. */
  function finish() {
    if (invalid) {
      onInvalid?.();
      if (limits === undefined) setText(shown);
    } else if (commitOnBlur && text !== shown) {
      commit(text);
    }
  }

  return (
    <input
      type="text"
      inputMode={inputMode}
      aria-label={label}
      aria-invalid={invalid || undefined}
      data-limits={limits}
      autoComplete="off"
      placeholder={placeholder}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        if (!commitOnBlur) commit(event.target.value);
      }}
      onKeyDown={(event) => {
        if (commitOnBlur && event.key === "Enter") finish();
      }}
      onBlur={finish}
      className={`input min-h-11 w-20 text-center text-base tabular-nums ${
        invalid ? "input-error" : ""
      } ${className}`}
    />
  );
}
