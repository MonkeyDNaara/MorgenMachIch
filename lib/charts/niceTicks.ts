const STEPS = [1, 2, 2.5, 5];

/**
 * Round axis values around `min`…`max` (#574), e.g. 6–10 → 6, 8, 10: the smallest step of at
 * least `minStep` that needs at most `maxCount` values. A flat range gets one step of room on
 * both sides, never below 0.
 */
export function niceTicks(min: number, max: number, minStep = 1, maxCount = 4): number[] {
  for (let power = Math.floor(Math.log10(minStep)); ; power++) {
    for (const base of STEPS) {
      const step = base * 10 ** power;
      if (step < minStep) continue;
      let low = Math.floor(min / step);
      let high = Math.ceil(max / step);
      if (low === high) {
        low = Math.max(0, low - 1);
        high += 1;
      }
      const count = high - low + 1;
      if (count > maxCount) continue;
      return Array.from({ length: count }, (_, i) => Number(((low + i) * step).toFixed(6)));
    }
  }
}
