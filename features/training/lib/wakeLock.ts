/**
 * Keeps the screen on while the timer runs (#512, decision 10 of #506) with the Screen Wake
 * Lock API. The browser releases the lock when the page is hidden, so `onVisible()` requests it
 * again on return. `supported` is false where the API is missing (the UI shows a hint then).
 */
type Sentinel = { release: () => Promise<void>; released?: boolean };
type WakeLockApi = { request: (type: "screen") => Promise<Sentinel> };

export type WakeLock = {
  supported: boolean;
  /** Wanted on: keep the screen awake now and after the page comes back. */
  enable: () => Promise<void>;
  /** Wanted off (pause, finish, leaving). */
  disable: () => Promise<void>;
  /** Call on `visibilitychange` when the page is visible again. */
  onVisible: () => Promise<void>;
};

export function createWakeLock(api: WakeLockApi | null = defaultApi()): WakeLock {
  let wanted = false;
  let sentinel: Sentinel | null = null;

  async function acquire() {
    if (!api || !wanted || (sentinel && !sentinel.released)) return;
    try {
      sentinel = await api.request("screen");
      // Turned off meanwhile (a fast pause): let go of the lock we just got.
      if (!wanted) await release();
    } catch {
      sentinel = null; // e.g. battery saver or page not visible; tried again on return
    }
  }

  async function release() {
    const current = sentinel;
    sentinel = null;
    if (current && !current.released) await current.release().catch(() => {});
  }

  return {
    supported: api !== null,
    async enable() {
      wanted = true;
      await acquire();
    },
    async disable() {
      wanted = false;
      await release();
    },
    async onVisible() {
      if (wanted) {
        sentinel = sentinel?.released ? null : sentinel;
        await acquire();
      }
    },
  };
}

function defaultApi(): WakeLockApi | null {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return null;
  return navigator.wakeLock;
}
