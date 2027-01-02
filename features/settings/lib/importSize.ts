import { MAX_IMPORT_BYTES } from "@/lib/constants/limits";

/** Whether an exported file is above the import limit: counted in bytes, like the import does. */
export function isTooLargeToImport(text: string): boolean {
  return new TextEncoder().encode(text).length > MAX_IMPORT_BYTES;
}
