import { describe, expect, it, vi } from "vitest";
import { createBeeper } from "@/features/training/lib/beeper";

function fakeContext(state: AudioContextState = "suspended") {
  const ramp = vi.fn();
  const oscillator = {
    type: "",
    frequency: { value: 0 },
    connect: vi.fn((node: unknown) => node),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const gain = {
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: ramp },
    connect: vi.fn(),
  };
  oscillator.connect.mockReturnValue(gain);
  const context = {
    currentTime: 1,
    destination: {},
    state,
    resume: vi.fn(async () => {}),
    createOscillator: vi.fn(() => oscillator),
    createGain: vi.fn(() => gain),
  };
  return { context, oscillator };
}

describe("beeper (#512)", () => {
  it("is silent until the first tap unlocks audio, then beeps short tones", () => {
    const { context, oscillator } = fakeContext();
    const make = vi.fn(() => context as unknown as AudioContext);
    const beeper = createBeeper(make);
    beeper.beep("count");
    expect(context.createOscillator).not.toHaveBeenCalled();
    beeper.unlock();
    beeper.unlock();
    expect(make).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalled();
    beeper.beep("count");
    expect(oscillator.frequency.value).toBe(880);
    expect(oscillator.stop).toHaveBeenCalledWith(expect.closeTo(1.14, 5));
  });

  it("without Web Audio every call is a no-op", () => {
    const beeper = createBeeper(null);
    expect(() => {
      beeper.unlock();
      beeper.beep("phase");
    }).not.toThrow();
  });
});
