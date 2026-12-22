import { afterEach, describe, expect, it, vi } from "vitest";
import { onlineManager } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/api/client";
import { createQueryClient, loadFreshList, shouldRetry } from "@/lib/api/queries";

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

describe("loadFreshList (#564)", () => {
  const KEY = ["items"];
  afterEach(() => onlineManager.setOnline(true));

  function setup(ageMs: number) {
    const client = createQueryClient();
    client.setQueryData(KEY, ["cached"], { updatedAt: Date.now() - ageMs });
    return client;
  }

  it("keeps a list younger than 30 s and loads an older one again", async () => {
    const queryFn = vi.fn(async () => ["new"]);
    await expect(loadFreshList(setup(5_000), KEY, queryFn)).resolves.toEqual(["cached"]);
    expect(queryFn).not.toHaveBeenCalled();
    await expect(loadFreshList(setup(60_000), KEY, queryFn)).resolves.toEqual(["new"]);
  });

  it("falls back to the cached list when loading fails or takes too long", async () => {
    const failing = async () => Promise.reject(new ApiRequestError(500, "internal", "x"));
    await expect(loadFreshList(setup(60_000), KEY, failing)).resolves.toEqual(["cached"]);
    const hanging = () => new Promise<string[]>(() => {});
    await expect(loadFreshList(setup(60_000), KEY, hanging, 5)).resolves.toEqual(["cached"]);
  });

  it("doesn't load offline or while a change of the list is still being sent", async () => {
    const queryFn = vi.fn(async () => ["new"]);
    onlineManager.setOnline(false);
    await expect(loadFreshList(setup(60_000), KEY, queryFn)).resolves.toEqual(["cached"]);
    onlineManager.setOnline(true);
    const client = setup(60_000);
    let finish!: () => void;
    const change = client
      .getMutationCache()
      .build(client, {
        mutationKey: KEY,
        mutationFn: () => new Promise<void>((resolve) => (finish = resolve)),
      })
      .execute(undefined);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await expect(loadFreshList(client, KEY, queryFn)).resolves.toEqual(["cached"]);
    expect(queryFn).not.toHaveBeenCalled();
    finish();
    await change;
  });

  it("passes the error on when nothing is cached", async () => {
    const failing = async () => Promise.reject(new ApiRequestError(401, "unauthorized", "x"));
    await expect(loadFreshList(createQueryClient(), KEY, failing)).rejects.toMatchObject({
      status: 401,
    });
  });
});
