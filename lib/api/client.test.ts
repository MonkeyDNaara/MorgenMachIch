import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiRequestError, apiDownload, apiRequest, messageOf } from "@/lib/api/client";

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

describe("ApiRequestError details (#553)", () => {
  it("keeps the issue messages of a 422", async () => {
    const fetchImpl = vi.fn(async () =>
      json(422, {
        error: {
          code: "validation",
          message: "Invalid backup",
          details: { issues: [{ path: "", message: "Task 1 has no title." }] },
        },
      }),
    );
    const error = await apiRequest(Item, "/api/v1/backup", { method: "PUT", fetchImpl }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as ApiRequestError).details).toEqual(["Task 1 has no title."]);
  });

  it("has no details when the error body has none", async () => {
    const fetchImpl = vi.fn(async () =>
      json(429, { error: { code: "rate_limited", message: "Slow" } }),
    );
    const error = (await apiRequest(Item, "/x", { fetchImpl }).catch(
      (e: unknown) => e,
    )) as ApiRequestError;
    expect(error.details).toEqual([]);
    expect(error.message).toBe("Slow");
  });
});

describe("messageOf (#554)", () => {
  it("keeps the API's message for no answer and for a 4xx", () => {
    expect(messageOf(new ApiRequestError(0, "network", "No connection."), "Fallback")).toBe(
      "No connection.",
    );
    expect(messageOf(new ApiRequestError(403, "forbidden", "Not your label."), "Fallback")).toBe(
      "Not your label.",
    );
    expect(messageOf(new ApiRequestError(422, "validation", "Invalid task"), "Fallback")).toBe(
      "Invalid task",
    );
  });

  it("uses the fallback for a server error and for anything that isn't an API error", () => {
    expect(
      messageOf(new ApiRequestError(500, "internal", "Something went wrong."), "Fallback"),
    ).toBe("Fallback");
    expect(messageOf(new Error("boom"), "Fallback")).toBe("Fallback");
  });

  it("uses the fallback for a 4xx without the error contract (e.g. a proxy page)", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>Not found</html>", { status: 404 }));
    const error = await apiRequest(Item, "/api/v1/x", { fetchImpl }).catch((e: unknown) => e);
    expect(messageOf(error, "Fallback")).toBe("Fallback");
  });
});

describe("apiDownload (#553)", () => {
  it("returns the text and the file name of Content-Disposition", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('{"app":"morgenmachich"}', {
          headers: { "Content-Disposition": 'attachment; filename="b.json"' },
        }),
    );
    await expect(apiDownload("/api/v1/backup", fetchImpl)).resolves.toEqual({
      text: '{"app":"morgenmachich"}',
      fileName: "b.json",
    });
  });

  it("throws the API's error for a failed answer and a network error for none", async () => {
    const failing = vi.fn(async () =>
      json(401, { error: { code: "unauthorized", message: "Sign in." } }),
    );
    await expect(apiDownload("/api/v1/backup", failing)).rejects.toMatchObject({
      status: 401,
      message: "Sign in.",
    });
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(apiDownload("/api/v1/backup", offline)).rejects.toMatchObject({ status: 0 });
  });
});
