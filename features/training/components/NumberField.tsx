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
  placeholder?: string;
  className?: string;
};

/**
 * A number input for the session rows (#433): 44 px high and 16 px text (no zoom on iPhone),
 * the phone's number keyboard, and the text stays as typed while it is not a valid number
 * yet ("14," on the way to "14,5"). Valid values are committed at once (autosave).
 */
export default function NumberField({
  label,
  value,
  parse,
  format = String,
  onCommit,
  inputMode,
  placeholder,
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

  return (
    <input
      type="text"
      inputMode={inputMode}
      aria-label={label}
      aria-invalid={invalid || undefined}
      autoComplete="off"
      placeholder={placeholder}
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const parsed = parse(next);
        if (parsed !== undefined) {
          setSynced(parsed === null ? "" : format(parsed));
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        if (invalid) setText(shown);
      }}
      className={`input min-h-11 w-20 text-center text-base tabular-nums ${
        invalid ? "input-error" : ""
      } ${className}`}
    />
  );
}
