import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { once } from "node:events";
import { pipeToNodeResponse } from "next/dist/server/pipe-readable";
import { signalFromNodeResponse } from "next/dist/server/web/spec-extension/adapters/next-request";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectionEnder, rememberConnections } from "@/server/api/connection";
import { releaseWhenSent, SEND_LIMIT_MS } from "@/server/api/sending";

/** More than the buffers of a local connection hold. */
const ANSWER = Buffer.alloc(32 * 1024 * 1024, "x");

/** A local server that sends the way Next does, and clients that read nothing by themselves. */
async function setup() {
  const release = vi.fn();
  const responses: ServerResponse[] = [];
  const server = createServer(async (_request: IncomingMessage, res: ServerResponse) => {
    responses.push(res);
    const signal = signalFromNodeResponse(res);
    const request = new Request("http://localhost/api/v1/x", { signal });
    await Promise.resolve();
    const sent = await releaseWhenSent(new Response(ANSWER), request, release);
    await pipeToNodeResponse(sent.body!, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const sockets: Socket[] = [];
  const client = async () => {
    const mine = responses.length;
    const socket = connect((server.address() as AddressInfo).port, "127.0.0.1");
    sockets.push(socket);
    socket.on("error", () => {}).pause();
    socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    await vi.waitFor(() => expect(responses[mine]?.headersSent).toBe(true), { interval: 5 });
    return { socket, response: responses[mine] };
  };
  const close = () => {
    sockets.forEach((socket) => socket.destroy());
    server.close();
  };
  return { release, client, close };
}

beforeAll(() => rememberConnections());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("sending to a real connection (#665)", () => {
  it("ends the connection of a client that reads nothing after 120 seconds", async () => {
    const { release, client, close } = await setup();
    const { response } = await client();
    expect(release).not.toHaveBeenCalled();
    const closed = once(response, "close");
    vi.advanceTimersByTime(SEND_LIMIT_MS);
    await closed;
    expect(response.writableFinished).toBe(false);
    expect(release).toHaveBeenCalledOnce();
    close();
  });

  it("ends only the connection of that answer", async () => {
    const { client, close } = await setup();
    const first = await client();
    vi.advanceTimersByTime(SEND_LIMIT_MS / 2);
    const second = await client();
    const closed = once(first.response, "close");
    vi.advanceTimersByTime(SEND_LIMIT_MS / 2);
    await closed;
    expect(second.response.destroyed).toBe(false);
    close();
  });

  it("releases when the client closes the connection", async () => {
    const { release, client, close } = await setup();
    const { socket } = await client();
    expect(release).not.toHaveBeenCalled();
    socket.destroy();
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce(), { interval: 5 });
    close();
  });

  it("sends everything to a client that reads, and releases", async () => {
    const { release, client, close } = await setup();
    const { socket, response } = await client();
    let received = 0;
    socket.on("data", (data) => (received += data.length)).resume();
    if (!response.writableFinished) await once(response, "finish");
    expect(release).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(received).toBeGreaterThan(ANSWER.length), { interval: 5 });
    expect(console.warn).not.toHaveBeenCalled();
    close();
  });
});

describe("without a known connection (#665)", () => {
  it("says so once when the answer has to be ended", () => {
    const end = connectionEnder();
    expect(console.warn).not.toHaveBeenCalled();
    end();
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["[answers] no connection is known to end"],
    ]);
  });
});
