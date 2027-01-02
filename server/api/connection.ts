import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import type { ServerResponse } from "node:http";

/** Weak, because whatever a request starts (a timer, a database connection) keeps its context. */
type Connections = AsyncLocalStorage<WeakRef<ServerResponse>>;

// On globalThis: `instrumentation.ts` and the routes are bundled apart, each with its own modules.
const shared = globalThis as typeof globalThis & { __mmConnections?: Connections };
const connections = (shared.__mmConnections ??= new AsyncLocalStorage());

/**
 * Remembers the connection of every request (#665). A Route Handler only gets a web `Request`, and
 * an error in the body it returns doesn't end the connection while Next waits for the client to take
 * more. Called once at the start of the server, from `instrumentation.ts`.
 */
export function rememberConnections(): void {
  subscribe("http.server.request.start", (message) => {
    const { response } = message as { response: ServerResponse };
    connections.enterWith(new WeakRef(response));
  });
}

/**
 * Ends the connection of the current request, also in the middle of an answer. Ask for it while the
 * request runs and call the result only for an answer that isn't sent: when no connection is known
 * (any more), it can only log that.
 */
export function connectionEnder(): () => void {
  const connection = connections.getStore();
  return () => {
    const response = connection?.deref();
    if (response) response.destroy();
    else console.warn("[answers] no connection is known to end");
  };
}
