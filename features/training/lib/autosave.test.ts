import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave, type SaveStatus } from "@/features/training/lib/autosave";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(save: (value: number) => Promise<void>) {
  const statuses: SaveStatus[] = [];
  const autosave = createAutosave<number>({
    save,
    onStatus: (s) => statuses.push(s),
    delayMs: 800,
  });
  return { autosave, statuses };
}

describe("autosave (#433)", () => {
  it("saves only the latest value, once, after the debounce", async () => {
    const save = vi.fn(async () => {});
    const { autosave, statuses } = setup(save);
    autosave.schedule(1);
    autosave.schedule(2);
    await vi.advanceTimersByTimeAsync(799);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(2);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("a change during a save is saved right after it", async () => {
    let release = () => {};
    const save = vi
      .fn<(value: number) => Promise<void>>()
      .mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));
    const { autosave } = setup(save);
    autosave.schedule(1);
    await vi.advanceTimersByTimeAsync(800);
    autosave.schedule(2);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls.map(([v]) => v)).toEqual([1, 2]);
  });

  it("a failed save reports the error, keeps the value and saves it on retry", async () => {
    const save = vi
      .fn<(value: number) => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"));
    save.mockResolvedValue(undefined);
    const { autosave, statuses } = setup(save);
    autosave.schedule(7);
    await vi.advanceTimersByTimeAsync(800);
    expect(statuses.at(-1)).toBe("error");
    autosave.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls.map(([v]) => v)).toEqual([7, 7]);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("flush saves at once and rejects while the save fails", async () => {
    const save = vi.fn<(value: number) => Promise<void>>().mockRejectedValue(new Error("down"));
    const { autosave } = setup(save);
    autosave.schedule(3);
    await expect(autosave.flush()).rejects.toThrow("could not be saved");
    save.mockResolvedValue(undefined);
    await expect(autosave.flush()).resolves.toBeUndefined();
    expect(save).toHaveBeenLastCalledWith(3);
  });

  it("dispose saves a change that still waits for the debounce, without status calls", async () => {
    const save = vi.fn(async () => {});
    const { autosave, statuses } = setup(save);
    autosave.schedule(1);
    const before = statuses.length;
    autosave.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledWith(1);
    expect(statuses).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("saveNow skips the debounce", async () => {
    const save = vi.fn(async () => {});
    const { autosave } = setup(save);
    autosave.schedule(5);
    autosave.saveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledWith(5);
  });

  it("pause() holds changes back until resume() saves them (#573)", async () => {
    const save = vi.fn(async () => {});
    const { autosave } = setup(save);
    autosave.schedule(5);
    await autosave.pause();
    autosave.saveNow();
    autosave.schedule(6);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    autosave.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls).toEqual([[6]]);
  });

  it("pause() waits for a running save; drop() forgets it when it failed (#573)", async () => {
    let fail = () => {};
    const save = vi.fn(() => new Promise<void>((_, reject) => (fail = () => reject(new Error()))));
    const { autosave, statuses } = setup(save);
    autosave.schedule(5);
    await vi.advanceTimersByTimeAsync(1000);
    let paused = false;
    const pausing = autosave.pause().then(() => (paused = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(paused).toBe(false);
    fail();
    await pausing;
    autosave.drop();
    autosave.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("drop() forgets a waiting change, also when the page is left (#573)", async () => {
    const save = vi.fn(async () => {});
    const { autosave } = setup(save);
    autosave.schedule(5);
    autosave.drop();
    autosave.saveNow();
    autosave.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
  });
});
