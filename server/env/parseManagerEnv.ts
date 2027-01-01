import { z } from "zod";

/**
 * Manager chat environment (#631). Optional as a whole: with neither variable set the routes are
 * off (404 for everyone). Setting only one is a configuration error. Messages name the variable,
 * never its value.
 */
export const ManagerEnvSchema = z.object({
  /** The n8n webhook, e.g. `https://<domain>/webhook/manager`. */
  MANAGER_API_URL: z.string().regex(/^https:\/\/\S+$/, "must be an https:// URL"),
  /** Its own Header Auth secret (`X-Api-Key`), not the one of the learning agent. */
  MANAGER_API_KEY: z.string().min(32, "must be at least 32 characters"),
});

export type ManagerEnv = z.infer<typeof ManagerEnvSchema>;

const NAMES = Object.keys(ManagerEnvSchema.shape) as (keyof ManagerEnv)[];

/** The Manager settings, or null when the feature is off (no variable set). */
export function parseManagerEnv(source: Record<string, string | undefined>): ManagerEnv | null {
  const values = Object.fromEntries(NAMES.map((name) => [name, source[name]?.trim() || undefined]));
  if (NAMES.every((name) => values[name] === undefined)) return null;
  const problems: string[] = [];
  const result = ManagerEnvSchema.safeParse(values);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const message = issue.code === "invalid_type" ? "missing" : issue.message;
      problems.push(`${issue.path.join(".")}: ${message}`);
    }
  }
  // The Manager can create tasks: a leaked learning key must not open it.
  if (values.MANAGER_API_KEY && values.MANAGER_API_KEY === source.LEARNING_API_KEY?.trim()) {
    problems.push("MANAGER_API_KEY: must differ from LEARNING_API_KEY");
  }
  if (result.success && problems.length === 0) return result.data;
  throw new Error(`Invalid manager environment — ${problems.join("; ")}. See .env.example.`);
}
