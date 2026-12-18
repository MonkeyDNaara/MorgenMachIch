import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/lib/api/client";
import { createQueryClient, shouldRetry } from "@/lib/api/queries";

describe("query defaults (#549)", () => {
  it("retries no answer and server errors twice, a 4xx never", () => {
    const network = new ApiRequestError(0, "network", "x");
    expect(shouldRetry(0, network)).toBe(true);
    expect(shouldRetry(1, new ApiRequestError(503, "unknown", "x"))).toBe(true);
    expect(shouldRetry(2, network)).toBe(false);
    expect(shouldRetry(0, new ApiRequestError(401, "unauthorized", "x"))).toBe(false);
    expect(shouldRetry(0, new ApiRequestError(422, "validation", "x"))).toBe(false);
  });

  it("never queues a change for later", () => {
    const mutations = createQueryClient().getDefaultOptions().mutations;
    expect(mutations?.networkMode).toBe("always");
    expect(mutations?.retry).toBe(false);
  });
});
