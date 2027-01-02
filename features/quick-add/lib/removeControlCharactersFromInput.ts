import { removeControlCharacters } from "@/lib/domain/controlCharacters";

/**
 * Removes pasted control characters (#665) from the field itself and keeps the cursor where it was.
 * React alone would move it to the end. Does nothing when there are none, so typing and IME
 * composition stay untouched.
 */
export function removeControlCharactersFromInput(input: HTMLInputElement): void {
  const typed = input.value;
  const next = removeControlCharacters(typed);
  if (next === typed) return;
  const caret = removeControlCharacters(
    typed.slice(0, input.selectionStart ?? typed.length),
  ).length;
  input.value = next;
  input.setSelectionRange(caret, caret);
}
