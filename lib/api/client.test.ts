import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiRequestError, apiRequest } from "@/lib/api/client";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const Item = z.object({ id: z.string() });

describe("apiRequest (#549)", () => {
  it("returns the checked `data` of a 2xx answer", async () => {
    const fetchImpl = vi.fn(async () => json(200, { data: [{ id: "a" }] }));
    await expect(apiRequest(z.array(Item), "/api/v1/tasks", { fetchImpl })).resolves.toEqual([
      { id: "a" },
    ]);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/tasks",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("sends writes as JSON, also without a body", async () => {
    const fetchImpl = vi.fn(async () => json(201, { data: { id: "a" } }));
    await apiRequest(Item, "/api/v1/tasks", { method: "POST", body: { title: "x" }, fetchImpl });
    await apiRequest(Item, "/api/v1/tasks/a/reorder", { method: "POST", fetchImpl });
    const [[, first], [, second]] = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(first.headers).toEqual({ "Content-Type": "application/json" });
    expect(first.body).toBe('{"title":"x"}');
    expect(second.headers).toEqual({ "Content-Type": "application/json" });
    expect(second.body).toBeUndefined();
  });

  it("resolves undefined for 204 No Content", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(
      apiRequest(z.undefined(), "/api/v1/tasks/a", { method: "DELETE", fetchImpl }),
    ).resolves.toBeUndefined();
  });

  it("throws the API's error contract with the status", async () => {
    const fetchImpl = vi.fn(async () =>
      json(422, { error: { code: "validation", message: "Title is required." } }),
    );
    const error = await apiRequest(Item, "/x", { fetchImpl }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 422, code: "validation", message: "Title is required." });
  });

  it("turns a failed fetch into a network error", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(apiRequest(Item, "/x", { fetchImpl })).rejects.toMatchObject({
      status: 0,
      code: "network",
    });
  });

  it("reports an answer that breaks the contract instead of passing it on", async () => {
    const fetchImpl = vi.fn(async () => json(200, { data: [{ nope: 1 }] }));
    await expect(apiRequest(z.array(Item), "/x", { fetchImpl })).rejects.toMatchObject({
      status: 200,
      code: "unknown",
    });
  });

  it("uses a generic message for an error answer without the contract", async () => {
    const fetchImpl = vi.fn(async () => new Response("Bad gateway", { status: 502 }));
    await expect(apiRequest(Item, "/x", { fetchImpl })).rejects.toMatchObject({
      status: 502,
      code: "unknown",
    });
  });

  it("knows which errors are worth a retry", () => {
    expect(new ApiRequestError(0, "network", "x").retryable).toBe(true);
    expect(new ApiRequestError(503, "unknown", "x").retryable).toBe(true);
    expect(new ApiRequestError(401, "unauthorized", "x").retryable).toBe(false);
    expect(new ApiRequestError(422, "validation", "x").retryable).toBe(false);
  });
});
