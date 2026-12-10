import "server-only";
import { isOwner } from "@/server/auth/isOwner";

/**
 * Is the signed-in user the learning owner? For Server Components (#467): /learn calls
 * `notFound()` on false, the dashboard row (#468) and the menu item (#469) render nothing.
 * The shared owner gate (#508): no n8n request, a stranger sees the plain not-found page.
 */
export function isLearningOwner(): Promise<boolean> {
  return isOwner();
}
