import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/server/api/errors";
import { createParallelLimiter } from "@/server/api/parallelLimit";

/** A task that runs until the test ends it. */
function manualTask() {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const fn = vi.fn(() => done);
  return { fn, finish, fail };
}
/** Lets every promise that is already settled run its callbacks. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createParallelLimiter (#609)", () => {
  it("runs at most `limit` at a time and starts the rest in the order they arrived", async () => {
    const limiter = createParallelLimiter({ limit: 2, maxWaiting: 10 });
    const tasks = Array.from({ length: 4 }, manualTask);
    const all = Promise.all(tasks.map(({ fn }) => limiter.run("a", fn)));
    await settle();
    expect(tasks.map(({ fn }) => fn.mock.calls.length)).toEqual([1, 1, 0, 0]);
    tasks[1].finish();
    await settle();
    expect(tasks.map(({ fn }) => fn.mock.calls.length)).toEqual([1, 1, 1, 0]);
    tasks[0].finish();
    await settle();
    expect(tasks.map(({ fn }) => fn.mock.calls.length)).toEqual([1, 1, 1, 1]);
    tasks[2].finish();
    tasks[3].finish();
    await all;
  });

  it("does not let one key hold up another", async () => {
    const limiter = createParallelLimiter({ limit: 1, maxWaiting: 10 });
    const blocked = manualTask();
    const first = limiter.run("a", blocked.fn);
    expect(await limiter.run("b", async () => "done")).toBe("done");
    blocked.finish();
    await first;
  });

  it("passes a failure on and starts the next one", async () => {
    const limiter = createParallelLimiter({ limit: 1, maxWaiting: 10 });
    const failing = manualTask();
    const first = limiter.run("a", failing.fn);
    const second = limiter.run("a", async () => "next");
    failing.fail(new Error("boom"));
    await expect(first).rejects.toThrow("boom");
    expect(await second).toBe("next");
  });

  it("frees the slot when the function throws before returning a promise", async () => {
    const limiter = createParallelLimiter({ limit: 1, maxWaiting: 0 });
    const thrower = () => {
      throw new Error("sync");
    };
    await expect(limiter.run("a", thrower)).rejects.toThrow("sync");
    expect(await limiter.run("a", async () => "next")).toBe("next");
  });

  it("refuses with 429 and Retry-After when too many are waiting, and recovers", async () => {
    const limiter = createParallelLimiter({ limit: 1, maxWaiting: 1 });
    const running = manualTask();
    const first = limiter.run("a", running.fn);
    const second = limiter.run("a", async () => "waited");
    const refused = vi.fn(async () => "never");
    const error = await limiter.run("a", refused).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: "rate_limited" });
    expect(Number((error as ApiError).headers["Retry-After"])).toBeGreaterThan(0);
    expect(refused).not.toHaveBeenCalled();
    running.finish();
    await first;
    expect(await second).toBe("waited");
    expect(await limiter.run("a", async () => "again")).toBe("again");
  });

  it("forgets a key once nothing of it runs or waits", async () => {
    const limiter = createParallelLimiter({ limit: 1, maxWaiting: 10 });
    const running = manualTask();
    const first = limiter.run("a", running.fn);
    const second = limiter.run("a", async () => {});
    expect(limiter.size()).toBe(1);
    running.finish();
    await Promise.all([first, second]);
    expect(limiter.size()).toBe(0);
  });

  it("gives an acquired slot back once, however often it is released (#665)", async () => {
    const limiter = createParallelLimiter({ limit: 1, maxWaiting: 10 });
    const release = await limiter.acquire("a");
    const started: string[] = [];
    const next = limiter.acquire("a").then((done) => (started.push("b"), done));
    const last = limiter.acquire("a").then((done) => (started.push("c"), done));
    await settle();
    expect(started).toEqual([]);
    release();
    release();
    await settle();
    expect(started).toEqual(["b"]);
    (await next)();
    (await last)();
    expect(limiter.size()).toBe(0);
  });
});
