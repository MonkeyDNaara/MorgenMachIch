import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELD_ABOVE_BYTES, releaseWhenSent, SEND_LIMIT_MS } from "@/server/api/sending";

const LARGE = "ü0123456789".repeat(40_000);
const get = (init?: RequestInit) => new Request("http://localhost/api/v1/x", init);
/** Lets every promise that is already settled run its callbacks. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A body that comes in these chunks, and then ends or fails. */
function bodyOf(chunks: Uint8Array[], error?: Error): ReadableStream<Uint8Array> {
  const rest = [...chunks];
  return new ReadableStream({
    pull(controller) {
      const chunk = rest.shift();
      if (chunk) controller.enqueue(chunk);
      else if (error) controller.error(error);
      else controller.close();
    },
  });
}

async function send(response: Response, request = get()) {
  const release = vi.fn();
  return { release, sent: await releaseWhenSent(response, request, release) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("releaseWhenSent (#665)", () => {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": 'attachment; filename="x.json"',
    "Cache-Control": "no-store",
  };

  it.each([
    ["small", "{}"],
    ["large", LARGE],
  ])("keeps status, headers and bytes of a %s answer", async (_, text) => {
    const original = new Response(text, { status: 201, statusText: "Made", headers });
    const { sent, release } = await send(original);
    expect([sent.status, sent.statusText]).toEqual([201, "Made"]);
    expect(Object.fromEntries(sent.headers)).toEqual(
      Object.fromEntries(new Response(text, { headers }).headers),
    );
    expect(await sent.text()).toBe(text);
    expect(release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases up to 64 KB at once, also when nobody reads it", async () => {
    expect((await send(new Response("x".repeat(HELD_ABOVE_BYTES)))).release).toHaveBeenCalledOnce();
    expect((await send(new Response("x".repeat(HELD_ABOVE_BYTES + 1)))).release).not.toBeCalled();
  });

  it("releases an answer without a body and one to a HEAD request at once", async () => {
    expect((await send(new Response(null, { status: 204 }))).release).toHaveBeenCalledOnce();
    const head = await send(new Response(LARGE), get({ method: "HEAD" }));
    expect(head.release).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases a large one when the last piece is taken, not earlier", async () => {
    const { sent, release } = await send(new Response(LARGE));
    const reader = sent.body!.getReader();
    const size = Buffer.byteLength(LARGE);
    let taken = 0;
    while (taken < size) {
      const { value } = await reader.read();
      expect(value!.byteLength).toBeLessThanOrEqual(64 * 1024);
      taken += value!.byteLength;
      await settle();
      expect(release).not.toHaveBeenCalled();
    }
    expect((await reader.read()).done).toBe(true);
    expect(release).toHaveBeenCalledOnce();
  });

  it("queues copies, which don't hold the whole answer in memory", async () => {
    const original = Uint8Array.from({ length: 200_000 }, (_, i) => i % 251);
    const { sent } = await send(new Response(bodyOf([original])));
    const pieces: Uint8Array[] = [];
    const reader = sent.body!.getReader();
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      pieces.push(read.value);
    }
    expect(Math.max(...pieces.map((piece) => piece.buffer.byteLength))).toBeLessThanOrEqual(65_536);
    expect(Buffer.concat(pieces).equals(original)).toBe(true);
  });

  it("sends a body of several chunks completely and in order", async () => {
    const parts = ["a", "b", "c"].map((letter) => letter.repeat(50_000));
    const body = bodyOf(parts.map((part) => Buffer.from(part)));
    const { sent, release } = await send(new Response(body));
    expect(release).not.toHaveBeenCalled();
    expect(await sent.text()).toBe(parts.join(""));
    expect(release).toHaveBeenCalledOnce();
  });

  it("releases when the client has gone", async () => {
    const cancelled = await send(new Response(LARGE));
    await cancelled.sent.body!.cancel();
    expect(cancelled.release).toHaveBeenCalledOnce();

    const client = new AbortController();
    const left = await send(new Response(LARGE), get({ signal: client.signal }));
    expect(left.release).not.toHaveBeenCalled();
    client.abort();
    expect(left.release).toHaveBeenCalledOnce();

    const early = await send(new Response(LARGE), get({ signal: AbortSignal.abort() }));
    expect(early.release).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("releases when the body fails, and passes the error on", async () => {
    const failing = bodyOf([new Uint8Array(HELD_ABOVE_BYTES + 1)], new Error("broken"));
    const { sent, release } = await send(new Response(failing));
    await expect(sent.arrayBuffer()).rejects.toThrow("broken");
    expect(release).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends an answer that nobody takes after 120 seconds, with one line in the log", async () => {
    const { sent, release } = await send(new Response(LARGE));
    vi.advanceTimersByTime(SEND_LIMIT_MS - 1);
    expect(release).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(release).toHaveBeenCalledOnce();
    await expect(sent.text()).rejects.toMatchObject({ name: "AbortError" });
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      // No server here, so there is no connection to end.
      ["[answers] no connection is known to end"],
      ["[answers] an answer was ended after 120000 ms of sending"],
    ]);
  });

  it("ends one that is taken too slowly in the middle", async () => {
    const { sent, release } = await send(new Response(LARGE));
    const reader = sent.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    vi.advanceTimersByTime(SEND_LIMIT_MS);
    await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    expect(release).toHaveBeenCalledOnce();
  });

  it("releases once when the client leaves at the limit", async () => {
    const client = new AbortController();
    const { sent, release } = await send(new Response(LARGE), get({ signal: client.signal }));
    vi.advanceTimersByTime(SEND_LIMIT_MS);
    client.abort();
    await sent.body!.cancel().catch(() => {});
    expect(release).toHaveBeenCalledOnce();
  });

  it("doesn't keep the process alive", async () => {
    vi.useRealTimers();
    const timers = vi.spyOn(globalThis, "setTimeout");
    const { sent } = await send(new Response(LARGE));
    const timer = timers.mock.results.at(-1)!.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    await sent.body!.cancel();
  });
});
