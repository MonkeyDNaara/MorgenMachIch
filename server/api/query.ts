import "server-only";
import { ValidationError } from "@/server/services/errors";

/**
 * Query parameters of a route (#457): only the `allowed` names, each at most once.
 * An unknown or repeated parameter is a 422 with its name as the path — a typo such as
 * `?since=` must not silently return the full list.
 */
export function readQuery<K extends string>(
  request: Request,
  allowed: readonly K[],
): Partial<Record<K, string>> {
  const params = new URL(request.url).searchParams;
  const issues: { path: string; message: string }[] = [];
  const result: Partial<Record<K, string>> = {};
  for (const name of new Set(params.keys())) {
    if (!(allowed as readonly string[]).includes(name)) {
      issues.push({ path: name, message: "Unknown query parameter" });
    } else if (params.getAll(name).length > 1) {
      issues.push({ path: name, message: "Send this query parameter only once" });
    } else {
      result[name as K] = params.get(name) as string;
    }
  }
  if (issues.length > 0) throw new ValidationError("query", issues);
  return result;
}
