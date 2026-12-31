import "server-only";
import type { DashboardSource } from "@/lib/types/dashboard";
import type { Credential } from "@/server/api/handler";
import { ForbiddenError } from "@/server/services/errors";

const AGENTS: ReadonlySet<string> = new Set<DashboardSource>(["work", "improvement", "manager"]);

/**
 * Who writes a dashboard entry (#426): the session is the app itself, a key is the agent it is
 * named after (Niko, 2026-12-31) — "manager-agent", "Manager Agent" and "manager" are the
 * manager. Key names never change after creation and are unique among the active keys. Any other
 * name is refused, so an entry never carries a guessed source.
 */
export function dashboardSource(credential: Credential): DashboardSource {
  if (credential.kind === "session") return "ui";
  const agent = credential.name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+agent$/, "");
  if (!AGENTS.has(agent)) {
    throw new ForbiddenError(
      "Only a key named work-agent, improvement-agent or manager-agent may write to the dashboard.",
    );
  }
  return agent as DashboardSource;
}

/** Suggestions and waiting items come from the Manager; no other agent may replace its lists. */
export function managerSource(credential: Credential): DashboardSource {
  const source = dashboardSource(credential);
  if (source !== "manager" && source !== "ui") {
    throw new ForbiddenError("Only the manager-agent key may write this list.");
  }
  return source;
}
