/**
 * Short Web Audio beeps for the interval timer (#512, decision 9 of #506). iOS Safari only
 * plays audio started from a user gesture, so `unlock()` is called on the first tap (Start)
 * and creates / resumes the AudioContext there. Without Web Audio every call is a no-op.
 */
export type BeepKind = "count" | "phase" | "done";

const TONES: Record<BeepKind, { hz: number; ms: number }> = {
  count: { hz: 880, ms: 120 },
  phase: { hz: 1320, ms: 280 },
  done: { hz: 660, ms: 700 },
};

type AudioContextLike = Pick<
  AudioContext,
  "currentTime" | "destination" | "state" | "resume" | "createOscillator" | "createGain"
>;

export type Beeper = { unlock: () => void; beep: (kind: BeepKind) => void };

export function createBeeper(
  makeContext: (() => AudioContextLike) | null = defaultContextFactory(),
): Beeper {
  let context: AudioContextLike | null = null;
  return {
    unlock() {
      if (!makeContext) return;
      context ??= makeContext();
      if (context.state === "suspended") void context.resume();
    },
    beep(kind) {
      if (!context) return;
      const { hz, ms } = TONES[kind];
      const start = context.currentTime;
      const end = start + ms / 1000;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = hz;
      // A short fade in and out, so the beep does not click.
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.4, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end + 0.02);
    },
  };
}

function defaultContextFactory(): (() => AudioContextLike) | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctor ? () => new Ctor() : null;
}
