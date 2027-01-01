import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError } from "@/server/api/errors";
import { callManager } from "@/server/manager/client";

const ENV = {
  MANAGER_API_URL: "https://n8n.example/webhook/manager",
  MANAGER_API_KEY: "m".repeat(40),
};
const SEND = { action: "send", text: "private words" } as const;
const Schema = z.object({ id: z.string() });

const log = vi.spyOn(console, "error");
beforeEach(() => void log.mockReset().mockImplementation(() => {}));
afterEach(() => {
  // Whatever happens, the log names neither the secret nor the address nor the chat.
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/mmmm|n8n\.example|private/);
});

const answer = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));

async function failure(fetchImpl: typeof fetch, timeoutMs?: number) {
  const error = await callManager(ENV, SEND, Schema, { fetchImpl, timeoutMs }).catch((e) => e);
  expect(error).toBeInstanceOf(ApiError);
  const { status, code, message } = error as ApiError;
  expect(message).not.toMatch(/mmmm|n8n\.example|private/);
  return [status, code];
}

describe("callManager (#631)", () => {
  it("posts the action with the key and returns the data", async () => {
    const fetchImpl = answer('{"ok":true,"data":{"id":"1","extra":true}}');
    expect(await callManager(ENV, SEND, Schema, { fetchImpl })).toEqual({ id: "1" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENV.MANAGER_API_URL);
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect((init.headers as Record<string, string>)["X-Api-Key"]).toBe(ENV.MANAGER_API_KEY);
    expect(JSON.parse(init.body as string)).toEqual(SEND);
  });

  it.each([
    ["running", 409, "conflict"],
    ["not_found", 404, "not_found"],
    ["invalid", 422, "validation"],
    ["off", 503, "manager_offline"],
    ["failed", 502, "manager_bad_answer"],
  ])("maps the refusal %s to %i %s", async (error, status, code) => {
    expect(await failure(answer(JSON.stringify({ ok: false, error })))).toEqual([status, code]);
  });

  it.each([
    ["offline ngrok", answer("<html>ERR_NGROK_3200</html>", 404)],
    ["ngrok's warning page", answer("<html>", 200)],
    ["a wrong key", answer("Authorization data is wrong!", 403)],
    ["an unpublished workflow", answer('{"code":404,"message":"not registered"}', 404)],
    ["a failed workflow", answer('{"message":"private words"}', 500)],
    ["an empty answer", answer("")],
    ["a network error", vi.fn(async () => Promise.reject(new TypeError("fetch n8n.example")))],
  ])("calls %s offline", async (_, fetchImpl) => {
    expect(await failure(fetchImpl)).toEqual([503, "manager_offline"]);
  });

  it("gives up after the timeout", async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      );
    expect(await failure(hang, 20)).toEqual([503, "manager_offline"]);
  });

  it.each([
    '{"id":"1"}',
    '{"ok":true,"data":{"id":"private"}}'.replace('"private"', "5"),
    '{"ok":false,"error":"private words"}',
    "null",
  ])("answers 502 for JSON that breaks the contract: %s", async (body) => {
    expect(await failure(answer(body))).toEqual([502, "manager_bad_answer"]);
  });
});
