import "server-only";
import { connectionEnder } from "@/server/api/connection";

/** An answer above this size counts until it is sent (#665). */
export const HELD_ABOVE_BYTES = 64 * 1024;
/** How long sending such an answer may take. */
export const SEND_LIMIT_MS = 120_000;
/** What goes to the connection at once: the next piece waits until the client has taken this one. */
const PIECE_BYTES = 64 * 1024;

type Reader = ReadableStreamDefaultReader<Uint8Array>;

/**
 * Reads until the size is known to be above `HELD_ABOVE_BYTES`, or to the end. Routes build their
 * answers from a string, which comes as one chunk, so nothing is copied.
 */
async function readStart(reader: Reader): Promise<{ chunks: Uint8Array[]; complete: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size <= HELD_ABOVE_BYTES) {
    const { done, value } = await reader.read();
    if (done) return { chunks, complete: true };
    chunks.push(value);
    size += value.byteLength;
  }
  return { chunks, complete: false };
}

/**
 * The same answer, which calls `release` once it no longer takes the server's memory: at once when it
 * is small, otherwise when the client has taken all of it, has gone, or `SEND_LIMIT_MS` are over.
 * After the limit the connection is ended too, so the client sees an incomplete answer. When this
 * fails, `release` is the caller's.
 */
export async function releaseWhenSent(
  response: Response,
  request: Request,
  release: () => void,
): Promise<Response> {
  // The answer to a HEAD request goes out without its body: nobody would read or cancel it.
  if (!response.body || request.method === "HEAD") {
    release();
    return response;
  }
  const { status, statusText, headers } = response;
  const reader: Reader = response.body.getReader();
  const { chunks, complete } = await readStart(reader);
  if (complete) {
    release();
    return new Response(Buffer.concat(chunks), { status, statusText, headers });
  }
  return new Response(inPieces(chunks, reader, request, release), { status, statusText, headers });
}

/** `chunks` and then the rest of `reader`, taken piece by piece; `release` is called once. */
function inPieces(
  chunks: Uint8Array[],
  reader: Reader,
  request: Request,
  release: () => void,
): ReadableStream<Uint8Array> {
  const endConnection = connectionEnder();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  let finished = false;

  function finish() {
    finished = true;
    clearTimeout(timer);
    request.signal.removeEventListener("abort", stop);
    chunks.length = 0;
    release();
  }
  /** Gives the answer up. Next sends nothing more and logs nothing for an `AbortError`. */
  function stop() {
    if (finished) return;
    finish();
    reader.cancel().catch(() => {});
    stream.error(new DOMException("The answer was ended before it was sent.", "AbortError"));
  }
  const timer = setTimeout(() => {
    stop();
    endConnection();
    console.warn(`[answers] an answer was ended after ${SEND_LIMIT_MS} ms of sending`);
  }, SEND_LIMIT_MS);
  // Doesn't keep the process alive.
  timer.unref();

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        stream = controller;
      },
      async pull() {
        try {
          if (chunks.length === 0) {
            const { done, value } = await reader.read();
            if (finished) return;
            if (done) {
              finish();
              stream.close();
              return;
            }
            chunks.push(value);
          }
          const [chunk] = chunks;
          // A copy: a queued view would keep the whole answer in memory after the place is free.
          stream.enqueue(new Uint8Array(chunk.subarray(0, PIECE_BYTES)));
          if (chunk.byteLength > PIECE_BYTES) chunks[0] = chunk.subarray(PIECE_BYTES);
          else chunks.shift();
        } catch (error) {
          if (!finished) finish();
          throw error;
        }
      },
      cancel: stop,
    },
    // Nothing in advance: a `pull` means that the client has taken the piece before.
    { highWaterMark: 0 },
  );
  // Next doesn't touch the body of a client that left before the answer was ready.
  if (request.signal.aborted) stop();
  else request.signal.addEventListener("abort", stop);
  return body;
}
