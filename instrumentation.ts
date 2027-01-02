/** Runs once when the server starts, before the first request (#665). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { rememberConnections } = await import("@/server/api/connection");
  rememberConnections();
}
