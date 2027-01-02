import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/server/api/errors";
import { FULL_READ_LIMIT_MS, readSlot, runFullRead } from "@/server/api/readSlot";

/** A read that runs until the test ends it. */
function manualRead() {
  let finish!: (value: string) => void;
  let fail!: (error: Error) => void;
  const done = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const fn = vi.fn(() => done);
  return { fn, finish, fail };
}

/** What a read has answered so far, without waiting for it. */
function watch(read: Promise<string>) {
  const state: { value?: string; error?: unknown } = {};
  read.then(
    (value) => (state.value = value),
    (error: unknown) => (state.error = error),
  );
  return state;
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("time limit for complete reads (#663)", () => {
  it("is 60 seconds", () => {
    expect(FULL_READ_LIMIT_MS).toBe(60_000);
  });

  it("ends a read above the limit with 503 `timeout` and starts the waiting one", async () => {
    const stuck = manualRead();
    const next = manualRead();
    const first = watch(runFullRead(stuck.fn));
    const second = watch(runFullRead(next.fn));

    await pass(FULL_READ_LIMIT_MS - 1);
    expect(first.error).toBeUndefined();
    expect(next.fn).not.toHaveBeenCalled();

    await pass(1);
    expect(first.error).toBeInstanceOf(ApiError);
    expect(first.error).toMatchObject({ status: 503, code: "timeout" });
    expect(next.fn).toHaveBeenCalledTimes(1);

    next.finish("data");
    await pass(0);
    expect(second.value).toBe("data");
    expect(readSlot.size()).toBe(0);
  });

  it("doesn't count the time a read waits for its turn", async () => {
    const before = manualRead();
    const waited = manualRead();
    watch(runFullRead(before.fn));
    const second = watch(runFullRead(waited.fn));

    await pass(FULL_READ_LIMIT_MS - 1);
    before.finish("first");
    await pass(FULL_READ_LIMIT_MS - 1);
    expect(second.error).toBeUndefined();

    waited.finish("second");
    await pass(0);
    expect(second.value).toBe("second");
  });

  it.each([
    ["finishes", (read: ReturnType<typeof manualRead>) => read.finish("late")],
    ["fails", (read: ReturnType<typeof manualRead>) => read.fail(new Error("late"))],
  ])("frees the slot only once when an ended read %s later", async (_, end) => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const stuck = manualRead();
    const running = manualRead();
    const waiting = manualRead();
    const first = watch(runFullRead(stuck.fn));
    watch(runFullRead(running.fn));
    const third = watch(runFullRead(waiting.fn));
    await pass(FULL_READ_LIMIT_MS);

    end(stuck);
    await pass(0);
    // Node reports an unhandled rejection only after the microtasks; `setImmediate` is not faked.
    await new Promise((resolve) => setImmediate(resolve));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(first.error).toMatchObject({ code: "timeout" });
    expect(waiting.fn).not.toHaveBeenCalled();

    running.finish("data");
    await pass(0);
    expect(waiting.fn).toHaveBeenCalledTimes(1);
    waiting.finish("done");
    await pass(0);
    expect(third.value).toBe("done");
    expect(readSlot.size()).toBe(0);
  });

  it("gives a read within the limit its data and leaves no timer behind", async () => {
    const read = manualRead();
    const result = runFullRead(read.fn);
    await pass(FULL_READ_LIMIT_MS - 1);
    read.finish("data");
    expect(await result).toBe("data");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes an error within the limit on unchanged and leaves no timer behind", async () => {
    const error = new Error("boom");
    await expect(runFullRead(() => Promise.reject(error))).rejects.toBe(error);
    expect(vi.getTimerCount()).toBe(0);
    expect(readSlot.size()).toBe(0);
  });
});
