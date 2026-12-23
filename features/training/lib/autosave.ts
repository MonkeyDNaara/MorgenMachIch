/**
 * Debounced autosave for the session view (#433), framework-free so it is tested with fake
 * timers. `schedule(value)` saves the latest value `delayMs` after the last change; only one
 * save runs at a time, and a change during a save is saved right after it. A failed save keeps
 * the value and waits for `retry()` (or the next change). `flush()` saves now and resolves when
 * everything is stored — the finish sheet calls it before completing. `dispose()` (leaving the
 * page) saves a pending change at once instead of dropping it, and only stops the status calls.
 * `pause()` holds waiting changes back and waits for a running save, while the session is being
 * discarded (#573). Then `drop()` forgets them, or `resume()` saves them if that failed.
 */
export type SaveStatus = "saved" | "pending" | "saving" | "error";

export type Autosave<T> = {
  schedule: (value: T) => void;
  flush: () => Promise<void>;
  retry: () => void;
  dispose: () => void;
  /** Saves a waiting change without the debounce (the page is being hidden). */
  saveNow: () => void;
  pause: () => Promise<void>;
  resume: () => void;
  drop: () => void;
};

export function createAutosave<T>({
  save,
  onStatus,
  delayMs = 800,
}: {
  save: (value: T) => Promise<void>;
  onStatus: (status: SaveStatus) => void;
  delayMs?: number;
}): Autosave<T> {
  let latest: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let failed = false;
  let disposed = false;
  let paused = false;

  const status = (next: SaveStatus) => {
    if (!disposed) onStatus(next);
  };

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  async function run(): Promise<void> {
    while (latest) {
      const { value } = latest;
      latest = null;
      status("saving");
      try {
        await save(value);
      } catch {
        // Keep the newest value: what failed, unless something newer came in meanwhile.
        latest ??= { value };
        failed = true;
        status("error");
        return;
      }
    }
    failed = false;
    status(latest ? "pending" : "saved");
  }

  function start(): Promise<void> {
    clearTimer();
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    schedule(value) {
      latest = { value };
      failed = false;
      clearTimer();
      if (running) {
        status("saving"); // saved right after the running save
        return;
      }
      status("pending");
      if (paused) return;
      timer = setTimeout(() => void start(), delayMs);
    },
    async flush() {
      while (latest || running) {
        if (running) await running;
        else await start();
        if (failed) throw new Error("The training could not be saved.");
      }
    },
    retry() {
      if (latest) void start();
    },
    dispose() {
      disposed = true;
      if (timer !== null) void start(); // a change still waiting for the debounce is saved now
    },
    saveNow() {
      if (latest && !failed && !paused) void start();
    },
    async pause() {
      paused = true;
      clearTimer();
      await running;
    },
    resume() {
      paused = false;
      if (latest) void start();
    },
    drop() {
      latest = null;
      failed = false;
      clearTimer();
      status("saved"); // nothing is waiting, so no "not saved" either
    },
  };
}
