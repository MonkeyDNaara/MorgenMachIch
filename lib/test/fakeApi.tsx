import type { ReactNode } from "react";
import { vi } from "vitest";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createQueryClient, queryKeys } from "@/lib/api/queries";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { applyTaskPatch } from "@/lib/domain/applyTaskPatch";
import type { Label, Task, TaskSeries } from "@/lib/types";

/**
 * Test-only stand-in for `/api/v1` (#550) — replaces the fake IndexedDB of the Dexie era for
 * component tests. Keeps tasks in memory, answers the task routes like the server (contract
 * `{ data }` / `{ error }`), records every call and can refuse the next write.
 */

type Call = { method: string; path: string; body: unknown };
type Failure = { status: number; code: string; message: string };

export type FakeApi = {
  tasks: Task[];
  labels: Label[];
  series: TaskSeries[];
  calls: Call[];
  /** Calls other than GET, as "METHOD path". */
  writes: () => string[];
  /** The next write matching `method` (and `pathPart`, if given) answers with this error. */
  failNext: (method: string, failure?: Partial<Failure>, pathPart?: string) => void;
  /** Holds writes back until `release()` — for "before the server answers" checks. */
  hold: () => { release: () => void };
  fetch: typeof fetch;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function createFakeApi(
  seed: { tasks?: Task[]; labels?: Label[]; series?: TaskSeries[] } = {},
) {
  const failures: { method: string; pathPart?: string; failure: Failure }[] = [];
  let gate: Promise<void> | null = null;
  const deleted = new Map<string, Task>();

  const api: FakeApi = {
    tasks: [...(seed.tasks ?? [])],
    labels: [...(seed.labels ?? [])],
    series: [...(seed.series ?? [])],
    calls: [],
    writes: () => api.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`),
    failNext: (method, failure = {}, pathPart) =>
      failures.push({
        method,
        pathPart,
        failure: { status: 500, code: "internal", message: "Something went wrong.", ...failure },
      }),
    hold: () => {
      let release!: () => void;
      gate = new Promise((resolve) => (release = resolve));
      return {
        release: () => {
          gate = null;
          release();
        },
      };
    },
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      api.calls.push({ method, path, body });
      if (method !== "GET" && gate) await gate;
      const index = failures.findIndex(
        (f) => f.method === method && (!f.pathPart || path.includes(f.pathPart)),
      );
      if (index >= 0) {
        const [{ failure }] = failures.splice(index, 1);
        return json(failure.status, { error: { code: failure.code, message: failure.message } });
      }
      return answer(api, deleted, method, path, body);
    }) as unknown as typeof fetch,
  };
  return api;
}

function answer(
  api: FakeApi,
  deleted: Map<string, Task>,
  method: string,
  path: string,
  body: unknown,
): Response {
  if (method === "GET" && path === "/api/v1/tasks") return json(200, { data: api.tasks });
  if (method === "GET" && path === "/api/v1/labels") return json(200, { data: api.labels });
  if (method === "GET" && path === "/api/v1/series") return json(200, { data: api.series });
  if (method === "POST" && path === "/api/v1/tasks") {
    const input = body as Partial<Task> & { title: string };
    const now = new Date().toISOString();
    const created: Task = {
      id: crypto.randomUUID(),
      status: "open",
      priority: "none",
      dueDate: null,
      allDay: false,
      labelIds: [],
      seriesId: null,
      completedAt: null,
      sortOrder: null,
      createdAt: now,
      updatedAt: now,
      ...input,
      subtasks: (input.subtasks ?? []).map((sub) => ({ ...sub, id: crypto.randomUUID() })),
    };
    api.tasks = [...api.tasks, created];
    return json(201, { data: created });
  }

  const match = path.match(/^\/api\/v1\/tasks\/([^/]+)(\/restore|\/reorder)?$/);
  if (!match) return json(404, { error: { code: "not_found", message: `No route ${path}` } });
  const id = decodeURIComponent(match[1]);
  const task = api.tasks.find((t) => t.id === id);
  if (match[2] === "/restore") {
    const gone = deleted.get(id);
    if (!gone) return json(404, { error: { code: "not_found", message: "Task not found" } });
    deleted.delete(id);
    api.tasks.push(gone);
    return json(200, { data: gone });
  }
  if (!task) return json(404, { error: { code: "not_found", message: "Task not found" } });
  if (match[2] === "/reorder") return new Response(null, { status: 204 });
  if (method === "PATCH") {
    const next = applyTaskPatch(task, body as Parameters<typeof applyTaskPatch>[1]);
    api.tasks = api.tasks.map((t) => (t.id === id ? next : t));
    return json(200, { data: next });
  }
  if (method === "DELETE") {
    api.tasks = api.tasks.filter((t) => t.id !== id);
    deleted.set(id, task);
    return new Response(null, { status: 204 });
  }
  return json(405, { error: { code: "method_not_allowed", message: method } });
}

/**
 * A query client with the fake's lists already loaded, plus the providers the app shell
 * gives every screen (cache, toasts). Install `api.fetch` as the global fetch first.
 */
export function apiWrapper(api: FakeApi): {
  client: QueryClient;
  Wrapper: (props: { children: ReactNode }) => ReactNode;
} {
  const client = createQueryClient();
  client.setQueryData(queryKeys.tasks, api.tasks);
  client.setQueryData(queryKeys.labels, api.labels);
  client.setQueryData(queryKeys.series, api.series);
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
  }
  return { client, Wrapper };
}
