import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/server/api/errors";
import {
  FULL_READ_LIMIT_MS,
  MAX_ENDED_READS,
  MAX_WAITING_FULL_READS,
  readSlot,
  runFullRead,
} from "@/server/api/readSlot";

/** Finishes what a test left running: ended reads count until then, also for the next test. */
const unfinished: (() => void)[] = [];

/** A read that runs until the test ends it. */
function manualRead() {
  let finish!: (value: string) => void;
  let fail!: (error: Error) => void;
  const done = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  unfinished.push(() => finish("left over"));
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

let warn: ReturnType<typeof vi.spyOn>;
let logError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  logError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  for (const finish of unfinished.splice(0)) {
    finish();
    await pass(0);
  }
  expect(readSlot.size()).toBe(0);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The unhandled rejections while `run` runs. Node reports one only after the microtasks. */
async function unhandledDuring(run: () => Promise<void>) {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  await run();
  await new Promise((resolve) => setImmediate(resolve)); // not faked
  process.off("unhandledRejection", unhandled);
  return unhandled.mock.calls;
}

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

describe("ended reads that still run (#663)", () => {
  type Read = ReturnType<typeof manualRead>;

  /** Starts `n` reads one after another; each is ended by the limit and goes on. */
  async function endedReads(n: number) {
    const list: (Read & { client: ReturnType<typeof watch> })[] = [];
    for (let i = 0; i < n; i++) {
      const read = manualRead();
      const client = watch(runFullRead(read.fn));
      await pass(0);
      expect(read.fn).toHaveBeenCalledTimes(1);
      await pass(FULL_READ_LIMIT_MS);
      expect(client.error).toMatchObject({ status: 503, code: "timeout" });
      list.push({ ...read, client });
    }
    return list;
  }
  const startNext = async () => {
    const read = manualRead();
    const client = watch(runFullRead(read.fn));
    await pass(0);
    return { ...read, client };
  };

  it("allows 2", () => {
    expect(MAX_ENDED_READS).toBe(2);
  });

  it.each([1, 2])("starts the next read at once after %i", async (n) => {
    await endedReads(n);
    const next = await startNext();
    expect(next.fn).toHaveBeenCalledTimes(1);
    next.finish("data");
    await pass(0);
    expect(next.client.value).toBe("data");
    expect(readSlot.size()).toBe(0);
  });

  it.each([
    ["first", 0, "finishes"],
    ["second", 1, "finishes"],
    ["third", 2, "finishes"],
    ["first", 0, "fails"],
    ["third", 2, "fails"],
  ])("lets the next read wait after 3 until the %s (%i) %s", async (_, index, end) => {
    const calls = await unhandledDuring(async () => {
      const ended = await endedReads(3); // all three clients have their 503
      const next = await startNext();
      const afterNext = await startNext();
      await pass(3 * FULL_READ_LIMIT_MS);
      expect(next.fn).not.toHaveBeenCalled();

      if (end === "finishes") ended[index].finish("late");
      else ended[index].fail(new Error("late"));
      await pass(0);
      expect(next.fn).toHaveBeenCalledTimes(1);
      expect(afterNext.fn).not.toHaveBeenCalled();

      // The wait didn't count towards its 60 seconds.
      await pass(FULL_READ_LIMIT_MS - 1);
      next.finish("data");
      await pass(0);
      expect(next.client.value).toBe("data");
      expect(afterNext.fn).toHaveBeenCalledTimes(1);
      afterNext.finish("data");
      await pass(0);
      expect(readSlot.size()).toBe(0);
    });
    expect(calls).toEqual([]);
  });

  it("starts only one read when several finish at the same time, and counts each once", async () => {
    const ended = await endedReads(3);
    const next = await startNext();
    const afterNext = await startNext();
    ended[0].finish("late");
    ended[1].fail(new Error("late"));
    ended[2].finish("late");
    await pass(0);
    expect(next.fn).toHaveBeenCalledTimes(1);
    expect(afterNext.fn).not.toHaveBeenCalled();
    next.finish("data");
    afterNext.finish("data");
    await pass(0);
    expect(readSlot.size()).toBe(0);

    // None is left, so again 2 may go on and the third keeps the slot.
    await endedReads(3);
    expect((await startNext()).fn).not.toHaveBeenCalled();
  });

  it("keeps the slot again when the read that got it is ended too", async () => {
    const [first, second] = await endedReads(3);
    const next = await startNext();
    const afterNext = await startNext();
    first.finish("late");
    await pass(FULL_READ_LIMIT_MS);
    expect(next.client.error).toMatchObject({ code: "timeout" });
    expect(afterNext.fn).not.toHaveBeenCalled();
    second.finish("late");
    await pass(0);
    expect(afterNext.fn).toHaveBeenCalledTimes(1);
  });

  it("still lets 50 reads wait and refuses the next one while the slot is kept", async () => {
    const [first] = await endedReads(3);
    const waiting = [];
    for (let i = 0; i < MAX_WAITING_FULL_READS; i++) waiting.push(await startNext());
    const refused = await startNext();
    expect(refused.client.error).toMatchObject({ status: 429, code: "rate_limited" });
    for (const read of waiting) read.finish("data");
    first.finish("late");
    await pass(0);
    expect(waiting.map((read) => read.client.value)).toEqual(waiting.map(() => "data"));
    expect(refused.fn).not.toHaveBeenCalled();
  });

  it("logs each ended read and its late end once, also while the slot is kept", async () => {
    const ended = await endedReads(3);
    await startNext();
    await pass(10 * FULL_READ_LIMIT_MS);
    expect(warn).toHaveBeenCalledTimes(4); // 3 ended reads and the kept slot
    ended[2].finish("late");
    await pass(0);
    expect(warn).toHaveBeenCalledTimes(5);
  });
});

describe("server log of complete reads (#663)", () => {
  const ENDED = "[reads] a complete read was ended after 60000 ms";
  const KEPT = "[reads] the slot is kept until an ended read finishes";

  /** A read that has just been ended by the limit. */
  async function endedRead() {
    const stuck = manualRead();
    watch(runFullRead(stuck.fn));
    await pass(FULL_READ_LIMIT_MS);
    return stuck;
  }

  it("logs the timeout once", async () => {
    await endedRead();
    await pass(FULL_READ_LIMIT_MS);
    expect(warn.mock.calls).toEqual([[ENDED]]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs the kept slot once, not for the first and second ended read", async () => {
    await endedRead();
    await endedRead();
    expect(warn.mock.calls).toEqual([[ENDED], [ENDED]]);

    await endedRead();
    await pass(10 * FULL_READ_LIMIT_MS);
    expect(warn.mock.calls).toEqual([[ENDED], [ENDED], [ENDED], [KEPT]]);
  });

  it("keeps and hands on the slot when logging that it is kept fails", async () => {
    warn.mockImplementation((message: unknown) => {
      if (message === KEPT) throw new Error("log is broken");
    });
    const unhandled = await unhandledDuring(async () => {
      const first = await endedRead();
      await endedRead();
      await endedRead();
      const next = manualRead();
      const client = watch(runFullRead(next.fn));
      await pass(0);
      expect(next.fn).not.toHaveBeenCalled();

      first.finish("late");
      await pass(0);
      expect(next.fn).toHaveBeenCalledTimes(1);
      next.finish("data");
      await pass(0);
      expect(client.value).toBe("data");
    });
    expect(warn).toHaveBeenCalledWith(KEPT);
    expect(unhandled).toEqual([]);
  });

  it("logs a late success with its duration, not its data", async () => {
    const stuck = await endedRead();
    await pass(1_500);
    stuck.finish("user data");
    await pass(0);
    expect(warn.mock.calls).toEqual([[ENDED], ["[reads] an ended read finished after 61500 ms"]]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs a late failure without the query's values", async () => {
    const stuck = await endedRead();
    stuck.fail(new DrizzleQueryError("select $1", ["user data"], new Error("gone")));
    await pass(0);
    expect(logError.mock.calls).toEqual([
      [
        "[reads] an ended read failed",
        {
          name: "DrizzleQueryError",
          query: "select $1",
          message: "Failed query",
          cause: { name: "Error", message: "gone" },
        },
      ],
    ]);
    expect(warn.mock.calls).toEqual([[ENDED]]);
  });

  it("logs nothing for a read that ends within the limit", async () => {
    const read = manualRead();
    const result = runFullRead(read.fn);
    await pass(FULL_READ_LIMIT_MS - 1);
    read.finish("data");
    await result;
    await expect(runFullRead(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await pass(FULL_READ_LIMIT_MS);
    expect(warn).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it("has no unhandled rejection when writing the log fails", async () => {
    logError.mockImplementation(() => {
      throw new Error("log is broken");
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const stuck = await endedRead();
    stuck.fail(new Error("late"));
    await pass(0);
    await new Promise((resolve) => setImmediate(resolve));
    process.off("unhandledRejection", unhandled);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
