type SetValue = { weightKg: number | null; reps: number | null };

/**
 * Whether set `a` beats set `b`: heavier wins; at equal weight (or both without weight) more
 * reps win. Shared by the progression route (#507) and the training stats (#574).
 */
export function isBetterSet(a: SetValue, b: SetValue): boolean {
  const weightA = a.weightKg ?? 0;
  const weightB = b.weightKg ?? 0;
  if (weightA !== weightB) return weightA > weightB;
  return (a.reps ?? 0) > (b.reps ?? 0);
}
