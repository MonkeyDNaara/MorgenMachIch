/** U+0000 to U+001F without tab, line feed and carriage return: they can't be seen or typed. */
const CONTROL = "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]";
const ANY = new RegExp(CONTROL);
const ALL = new RegExp(CONTROL, "g");

/** The API's message for a text that contains one (#665). */
export const NO_CONTROL_CHARACTERS =
  "Control characters aren't allowed, except tab and line breaks";

export const hasControlCharacter = (text: string): boolean => ANY.test(text);

export const removeControlCharacters = (text: string): string => text.replace(ALL, "");

/** Whether the removal leaves nothing of a text that had something (#665). */
export const isOnlyControlCharacters = (text: string): boolean =>
  text !== "" && removeControlCharacters(text) === "";

/**
 * Subtasks or template items without those whose title the removal would empty (#665): an empty
 * title is refused, and nobody could see or fix such a one. An item that was empty before stays.
 */
export const withoutControlOnlyTitles = <T extends { title: string }>(items: T[]): T[] =>
  items.filter(({ title }) => !isOnlyControlCharacters(title));

/** A form's text the way it is saved (#665): without control characters and spaces around it. */
export const textToSave = (text: string): string => removeControlCharacters(text).trim();

/** The same JSON value with `removeControlCharacters` in every text. */
export function withoutControlCharacters<T>(value: T): T;
export function withoutControlCharacters(value: unknown): unknown {
  if (typeof value === "string") return removeControlCharacters(value);
  if (Array.isArray(value)) return value.map((item) => withoutControlCharacters(item));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, withoutControlCharacters(item)]),
  );
}
