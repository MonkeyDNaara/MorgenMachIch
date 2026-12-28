type SetValue = { weightKg: number | null; reps: number | null };

/** Ranks below every real weight, which is never negative. */
const NOT_ENTERED = -1;

/**
 * Whether set `a` beats set `b`: heavier wins; at equal weight (or both without weight) more
 * reps win. A missing weight means "not entered", so any weight beats it, also 0 kg (#600). Shared by the progression route (#507) and the training stats (#574).
 */
export function isBetterSet(a: SetValue, b: SetValue): boolean {
  const weightA = a.weightKg ?? NOT_ENTERED;
  const weightB = b.weightKg ?? NOT_ENTERED;
  if (weightA !== weightB) return weightA > weightB;
  return (a.reps ?? 0) > (b.reps ?? 0);
}
