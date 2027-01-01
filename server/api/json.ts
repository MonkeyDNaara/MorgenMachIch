import "server-only";
import { ApiError } from "@/server/api/errors";
import { ValidationError } from "@/server/services/errors";

/** Default body limit for `/api/v1` (#455). */
export const MAX_JSON_BYTES = 1024 * 1024;

const NO_STORE = { "Cache-Control": "no-store" };

/** `application/json`, with or without parameters such as `; charset=utf-8`. */
export function isJsonContentType(value: string | null): boolean {
  return value?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

function tooLarge(maxBytes: number): ApiError {
  const mb = Math.round(maxBytes / (1024 * 1024));
  return new ApiError(413, "payload_too_large", `The request body is larger than ${mb} MB.`);
}

/** The body as bytes, stopping as soon as it passes the limit (no full read of a huge body). */
async function readBytes(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes);
  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge(maxBytes);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The JSON escape of a NUL character: Postgres can't store one in a `text` column (#597). Raw it
 * is no valid JSON anyway. An even number of backslashes before it is just text (`"\\u0000"`).
 */
const NUL_ESCAPE = /(?<!\\)(?:\\\\)*\\u0000/;

/** The body as text, "" when there is none: 415, 413, 400 for invalid UTF-8, 422 for a NUL. */
async function readBody(
  request: Request,
  { maxBytes = MAX_JSON_BYTES }: { maxBytes?: number },
): Promise<string> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    throw new ApiError(415, "unsupported_media_type", "Send the body as application/json.");
  }
  const bytes = await readBytes(request, maxBytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw invalidJson();
  }
  if (NUL_ESCAPE.test(text)) {
    throw new ValidationError("request body", [
      { path: "", message: "Text must not contain NUL characters" },
    ]);
  }
  return text;
}

/**
 * Reads a JSON request body as text (#460): 415 unless `Content-Type: application/json`, 413
 * above `maxBytes`, 400 for an empty body or invalid UTF-8. For routes that parse the text
 * themselves — the backup import hands it to `parseBackup`, so the up-to-5 MB body is parsed once.
 */
export async function readText(
  request: Request,
  options: { maxBytes?: number } = {},
): Promise<string> {
  const text = await readBody(request, options);
  if (text.trim() === "") throw invalidJson();
  return text;
}

function invalidJson(): ApiError {
  return new ApiError(400, "invalid_json", "The request body is not valid JSON.");
}

/**
 * Reads a JSON request body (#455): the checks of `readText`, plus 400 for unparsable JSON.
 * The result is `unknown` on purpose — the route validates it with a schema from
 * `lib/types/api.ts`.
 */
export async function readJson(
  request: Request,
  options: { maxBytes?: number } = {},
): Promise<unknown> {
  return parseJson(await readText(request, options));
}

/** `readJson` for a route whose body is optional (#559): `undefined` when none was sent. */
export async function readOptionalJson(request: Request): Promise<unknown> {
  const text = await readBody(request, {});
  return text.trim() === "" ? undefined : parseJson(text);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidJson();
  }
}

/** `200 { data, meta? }`. */
export function ok(data: unknown, meta?: Record<string, unknown>): Response {
  return Response.json(meta ? { data, meta } : { data }, { headers: NO_STORE });
}

/** `201 { data }` with the new resource's address in `Location`. */
export function created(data: unknown, location: string): Response {
  return Response.json({ data }, { status: 201, headers: { ...NO_STORE, Location: location } });
}

/** `202 { data }`: started, the result comes later. */
export function accepted(data: unknown): Response {
  return Response.json({ data }, { status: 202, headers: NO_STORE });
}

/** `204` without a body (deletes). */
export function noContent(): Response {
  return new Response(null, { status: 204, headers: NO_STORE });
}
