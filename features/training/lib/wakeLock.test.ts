import { describe, expect, it, vi } from "vitest";
import { createWakeLock } from "@/features/training/lib/wakeLock";

function fakeApi() {
  const sentinels: { release: ReturnType<typeof vi.fn>; released: boolean }[] = [];
  const api = {
    request: vi.fn(async () => {
      const sentinel = {
        released: false,
        release: vi.fn(async () => {
          sentinel.released = true;
        }),
      };
      sentinels.push(sentinel);
      return sentinel;
    }),
  };
  return { api, sentinels };
}

describe("wake lock (#512)", () => {
  it("holds the screen while wanted and lets go when not", async () => {
    const { api, sentinels } = fakeApi();
    const lock = createWakeLock(api);
    expect(lock.supported).toBe(true);
    await lock.enable();
    await lock.enable();
    expect(api.request).toHaveBeenCalledTimes(1);
    await lock.disable();
    expect(sentinels[0].release).toHaveBeenCalled();
  });

  it("asks again when the page is back after the browser released it", async () => {
    const { api, sentinels } = fakeApi();
    const lock = createWakeLock(api);
    await lock.enable();
    sentinels[0].released = true; // the browser releases it when the page is hidden
    await lock.onVisible();
    expect(api.request).toHaveBeenCalledTimes(2);
    await lock.disable();
    await lock.onVisible();
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it("a refused request is not an error; unsupported does nothing", async () => {
    const lock = createWakeLock({ request: vi.fn(async () => Promise.reject(new Error("no"))) });
    await expect(lock.enable()).resolves.toBeUndefined();
    const none = createWakeLock(null);
    expect(none.supported).toBe(false);
    await expect(none.enable()).resolves.toBeUndefined();
  });
});
