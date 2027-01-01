/** An on/off environment variable: on only for "1" or "true". */
export function isFlagOn(value: string | undefined): boolean {
  const flag = value?.trim().toLowerCase();
  return flag === "1" || flag === "true";
}
