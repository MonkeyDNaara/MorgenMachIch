import type { ReactNode } from "react";
import { vi } from "vitest";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createQueryClient, queryKeys } from "@/lib/api/queries";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { applyTaskPatch } from "@/lib/domain/applyTaskPatch";
import { buildBackup, parseBackup, serializeBackup } from "@/lib/domain/backup";
import { LABEL_COLOR_HEXES } from "@/lib/constants/labelColors";
import {
  DEFAULT_APP_SETTINGS,
  LabelSchema,
  TaskSeriesSchema,
  type AppSettings,
  type Label,
  type Task,
  type TaskSeries,
} from "@/lib/types";
import type { DashboardEntry, Decision } from "@/lib/types/dashboard";
import type { ManagerRun, ManagerStatus } from "@/lib/types/manager";

/**
 * Test-only stand-in for `/api/v1` (#550) — replaces the fake IndexedDB of the Dexie era for
 * component tests. Keeps tasks in memory, answers the task routes like the server (contract
 * `{ data }` / `{ error }`; since #551 also label ensure, series create / delete and the
 * settings read; since #552 series patch / counts and label create / patch / delete / usage;
 * since #553 data counts, delete all, backup export / import and the settings write),
 * records every call and can refuse the next write.
 */

type Call = { method: string; path: string; body: unknown };
type Failure = { status: number; code: string; message: string; details?: string[] };

export type FakeApi = {
  tasks: Task[];
  labels: Label[];
  series: TaskSeries[];
  settings: AppSettings;
  /** Only for the owner (#597); left out, `GET /data` answers without them. */
  training?: { trainings: number; workouts: number; exercises: number };
  /** The file `GET /training/backup` answers (#636). */
  trainingFile: string;
  /** Dashboard entries (#426): in the backup, and suggestions / waiting items. */
  dashboard: { dashboardEntries: number; dashboardItems: number };
  /** What `GET /dashboard` answers (#427), whatever the range. */
  entries: DashboardEntry[];
  /** The Manager Agent behind `/api/manager` (#632): its conversation and its scheduled runs. */
  manager: {
    online: boolean;
    runs: ManagerRun[];
    status: ManagerStatus["runs"];
    /** ms until accepted suggestions show up as a run: the Mac starts them in the background. */
    startDelay: number;
  };
  calls: Call[];
  /** Calls other than GET, as "METHOD path". */
  writes: () => string[];
  /** The next write matching `method` (and `pathPart`, if given) answers with this error. */
  failNext: (method: string, failure?: Partial<Failure>, pathPart?: string) => void;
  /** The next write matching `method` is done by the server, but its answer times out (#564). */
  timeOutNext: (method: string, pathPart?: string) => void;
  /** Holds writes back until `release()` — for "before the server answers" checks. */
  hold: () => { release: () => void };
  fetch: typeof fetch;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function createFakeApi(
  seed: {
    tasks?: Task[];
    labels?: Label[];
    series?: TaskSeries[];
    settings?: AppSettings;
    entries?: DashboardEntry[];
  } = {},
) {
  const failures: { method: string; pathPart?: string; failure: Failure }[] = [];
  let gate: Promise<void> | null = null;
  let timeOut: { method: string; pathPart: string; restore: () => void } | null = null;
  const deleted = new Map<string, Task>();

  const api: FakeApi = {
    tasks: [...(seed.tasks ?? [])],
    labels: [...(seed.labels ?? [])],
    series: [...(seed.series ?? [])],
    settings: seed.settings ?? DEFAULT_APP_SETTINGS,
    trainingFile: "{}",
    dashboard: { dashboardEntries: 0, dashboardItems: 0 },
    entries: [...(seed.entries ?? [])],
    manager: { online: true, runs: [], status: [], startDelay: 1_000 },
    calls: [],
    writes: () => api.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`),
    failNext: (method, failure = {}, pathPart) =>
      failures.push({
        method,
        pathPart,
        failure: { status: 500, code: "internal", message: "Something went wrong.", ...failure },
      }),
    timeOutNext: (method, pathPart = "") => {
      // `send` in lib/api/client.ts tells a timeout by its aborted signal.
      const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
      timeOut = { method, pathPart, restore: () => spy.mockRestore() };
    },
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
        const { details, ...error } = failure;
        const issues = details?.map((message) => ({ path: "", message }));
        return json(failure.status, { error: issues ? { ...error, details: { issues } } : error });
      }
      const response = answer(api, deleted, method, path, body);
      if (timeOut && timeOut.method === method && path.includes(timeOut.pathPart)) {
        timeOut.restore();
        timeOut = null;
        throw new DOMException("The operation timed out.", "TimeoutError");
      }
      return response;
    }) as unknown as typeof fetch,
  };
  return api;
}

const EMPTY_TASK = {
  status: "open",
  priority: "none",
  allDay: false,
  labelIds: [],
  subtasks: [],
  seriesId: null,
  completedAt: null,
  sortOrder: null,
} satisfies Partial<Task>;

function answer(
  api: FakeApi,
  deleted: Map<string, Task>,
  method: string,
  path: string,
  body: unknown,
): Response {
  if (path.startsWith("/api/manager/")) return answerManager(api.manager, method, path, body);
  if (method === "GET" && path === "/api/v1/tasks") return json(200, { data: api.tasks });
  if (method === "GET" && path === "/api/v1/labels") return json(200, { data: api.labels });
  if (method === "GET" && path === "/api/v1/series") return json(200, { data: api.series });
  if (method === "GET" && path === "/api/v1/settings") return json(200, { data: api.settings });
  if (method === "PATCH" && path === "/api/v1/settings") {
    api.settings = { ...api.settings, ...(body as Partial<AppSettings>) };
    return json(200, { data: api.settings });
  }
  const counts = () => ({
    tasks: api.tasks.length,
    taskSeries: api.series.length,
    labels: api.labels.length,
    ...api.dashboard,
  });
  if (method === "GET" && path === "/api/v1/data")
    return json(200, { data: { ...counts(), ...api.training } });
  if (method === "DELETE" && path === "/api/v1/data?confirm=delete-all-data") {
    api.tasks = [];
    api.series = [];
    api.labels = [];
    api.dashboard = { dashboardEntries: 0, dashboardItems: 0 };
    if (api.training) api.training = { trainings: 0, workouts: 0, exercises: 0 };
    api.settings = { ...api.settings, statsSince: null };
    return new Response(null, { status: 204 });
  }
  if (method === "GET" && path === "/api/v1/backup") {
    const data = { tasks: api.tasks, taskSeries: api.series, labels: api.labels };
    const text = serializeBackup(buildBackup({ ...data, settings: api.settings }));
    return new Response(text, {
      status: 200,
      headers: { "Content-Disposition": 'attachment; filename="morgenmachich-backup-test.json"' },
    });
  }
  if (method === "GET" && path === "/api/v1/training/backup") {
    return new Response(api.trainingFile, {
      status: 200,
      headers: {
        "Content-Disposition": 'attachment; filename="morgenmachich-backup-training-test.json"',
      },
    });
  }
  if (method === "PUT" && path === "/api/v1/training/backup") {
    const { trainings, workouts, exercises } = (body as { data: Record<string, unknown[]> }).data;
    api.training = {
      trainings: trainings.length,
      workouts: workouts.length,
      exercises: exercises.filter((row) => (row as { deletedAt: unknown }).deletedAt === null)
        .length,
    };
    return json(200, { data: api.training });
  }
  if (method === "PUT" && path === "/api/v1/backup") {
    const parsed = parseBackup(JSON.stringify(body));
    if (!parsed.ok) {
      const issues = parsed.errors.map((message) => ({ path: "", message }));
      return json(422, {
        error: { code: "validation", message: "Invalid backup", details: { issues } },
      });
    }
    const { tasks, taskSeries, labels, settings, dashboardEntries } = parsed.backup.data;
    api.tasks = tasks;
    api.series = taskSeries;
    api.labels = labels;
    if (dashboardEntries) api.dashboard.dashboardEntries = dashboardEntries.length;
    api.settings = { ...api.settings, statsSince: settings.statsSince };
    return json(200, { data: counts() });
  }
  if (method === "POST" && path === "/api/v1/labels/ensure") {
    const { names } = body as { names: string[] };
    const created: Label[] = [];
    const labels = names.map((name) => {
      const found = api.labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (found) return found;
      const label: Label = {
        id: crypto.randomUUID(),
        name,
        color: LABEL_COLOR_HEXES[0],
        createdAt: new Date().toISOString(),
      };
      api.labels = [...api.labels, label];
      created.push(label);
      return label;
    });
    return json(200, { data: { labels, created } });
  }
  if (method === "POST" && path === "/api/v1/series") {
    const now = new Date().toISOString();
    const created: TaskSeries = TaskSeriesSchema.parse({
      priority: "none",
      labelIds: [],
      subtaskTemplate: [],
      allDay: false,
      active: true,
      ...(body as object),
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });
    api.series = [...api.series, created];
    return json(201, { data: created });
  }
  const seriesMatch = path.match(/^\/api\/v1\/series\/([^/?]+)\?occurrences=(\w+)$/);
  if (method === "DELETE" && seriesMatch) {
    const id = decodeURIComponent(seriesMatch[1]);
    if (!api.series.some((s) => s.id === id)) {
      return json(404, { error: { code: "not_found", message: "Series not found" } });
    }
    api.series = api.series.filter((s) => s.id !== id);
    if (seriesMatch[2] === "all") api.tasks = api.tasks.filter((t) => t.seriesId !== id);
    return new Response(null, { status: 204 });
  }
  const seriesPath = path.match(/^\/api\/v1\/series\/([^/?]+)(\/occurrences)?$/);
  if (seriesPath) {
    const id = decodeURIComponent(seriesPath[1]);
    const series = api.series.find((s) => s.id === id);
    if (!series) return json(404, { error: { code: "not_found", message: "Series not found" } });
    if (seriesPath[2]) {
      const own = api.tasks.filter((t) => t.seriesId === id);
      const upcoming = own.filter((t) => t.status === "open").length;
      return json(200, { data: { upcoming, total: own.length } });
    }
    if (method === "PATCH") {
      const next = TaskSeriesSchema.parse({ ...series, ...(body as object) });
      api.series = api.series.map((s) => (s.id === id ? next : s));
      return json(200, { data: next });
    }
  }
  if (method === "POST" && path === "/api/v1/labels") {
    const input = body as { name: string; color: string };
    if (api.labels.some((l) => l.name.toLowerCase() === input.name.toLowerCase())) {
      return json(422, { error: { code: "validation", message: "Invalid label" } });
    }
    const label = LabelSchema.parse({
      ...input,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    });
    api.labels = [...api.labels, label];
    return json(201, { data: label });
  }
  const labelPath = path.match(/^\/api\/v1\/labels\/([^/?]+)(\/usage)?$/);
  if (labelPath) {
    const id = decodeURIComponent(labelPath[1]);
    const label = api.labels.find((l) => l.id === id);
    if (!label) return json(404, { error: { code: "not_found", message: "Label not found" } });
    if (labelPath[2]) {
      const taskCount = api.tasks.filter((t) => t.labelIds.includes(id)).length;
      return json(200, { data: { taskCount } });
    }
    if (method === "PATCH") {
      const next = LabelSchema.parse({ ...label, ...(body as object) });
      api.labels = api.labels.map((l) => (l.id === id ? next : l));
      return json(200, { data: next });
    }
    if (method === "DELETE") {
      api.labels = api.labels.filter((l) => l.id !== id);
      const drop = <T extends { labelIds: string[] }>(item: T) => ({
        ...item,
        labelIds: item.labelIds.filter((labelId) => labelId !== id),
      });
      api.tasks = api.tasks.map(drop);
      api.series = api.series.map(drop);
      return new Response(null, { status: 204 });
    }
  }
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

  if (method === "GET" && path.startsWith("/api/v1/dashboard?")) {
    return json(200, { data: api.entries });
  }
  const entryPath = path.match(/^\/api\/v1\/dashboard\/entries\/([^/]+)(\/decision)?$/);
  if (entryPath) return answerEntry(api, entryPath[1], body as { decision: Decision } | undefined);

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

/** Like the proxy and the script behind it (#631). A run goes on until the test ends it. */
function answerManager(
  manager: FakeApi["manager"],
  method: string,
  path: string,
  body: unknown,
): Response {
  const refuse = (status: number, code: string, message: string) =>
    json(status, { error: { code, message } });
  const working = () => refuse(409, "conflict", "The Manager is still working.");
  const isRunning = manager.runs.some((run) => run.status === "running");
  if (!manager.online) {
    return refuse(503, "manager_offline", "The Manager is offline. Is the Mac on?");
  }
  if (path === "/api/manager/status") return json(200, { data: { runs: manager.status } });
  if (path === "/api/manager/suggestions") {
    if (manager.status.some((run) => run.kind === "suggestions" && run.ok === null)) {
      return working();
    }
    const run = { kind: "suggestions", finishedAt: null, ok: null } as const;
    setTimeout(() => {
      manager.status = [
        { ...run, startedAt: new Date().toISOString() },
        ...manager.status.filter(({ kind }) => kind !== "suggestions"),
      ];
    }, manager.startDelay);
    return json(202, { data: null });
  }
  if (path === "/api/manager/messages") {
    if (method === "GET") return json(200, { data: { runs: manager.runs } });
    if (isRunning) return working();
    if (method === "DELETE") {
      manager.runs = [];
      return new Response(null, { status: 204 });
    }
    const { text } = body as { text: string };
    const id = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    manager.runs = [...manager.runs, { id, text, startedAt, status: "running" }];
    return json(202, { data: { id } });
  }
  const run = manager.runs.find(({ id }) => path === `/api/manager/runs/${id}`);
  if (!run) return refuse(404, "not_found", "That message doesn't exist.");
  if (method === "GET") return json(200, { data: run });
  if (run.status === "running") endRun(manager, { status: "failed", reason: "cancelled" });
  return new Response(null, { status: 204 });
}

type RunEnd =
  | { status: "answered"; answer: string }
  | { status: "failed"; reason: Extract<ManagerRun, { status: "failed" }>["reason"] };

/** Ends the run that is going on. */
export function endRun(manager: FakeApi["manager"], end: RunEnd): void {
  const finishedAt = new Date().toISOString();
  manager.runs = manager.runs.map((run) =>
    run.status === "running"
      ? { id: run.id, text: run.text, startedAt: run.startedAt, finishedAt, ...end }
      : run,
  );
}

/** Decides an entry like the server (without its conflict checks), or deletes it without a body. */
function answerEntry(api: FakeApi, id: string, body?: { decision: Decision }): Response {
  const entry = api.entries.find((e) => e.id === id);
  if (!entry) return json(404, { error: { code: "not_found", message: "Entry not found" } });
  if (!body) {
    api.entries = api.entries.filter((e) => e.id !== id);
    return new Response(null, { status: 204 });
  }
  const now = new Date().toISOString();
  const { decision } = body;
  const next: DashboardEntry = {
    ...entry,
    state: ({ accept: "accepted", dismiss: "dismissed", undo: "open" } as const)[decision],
    decidedAt: decision === "undo" ? null : now,
    updatedAt: now,
  };
  const setStatus = (status: Task["status"]) => {
    api.tasks = api.tasks.map((t) =>
      t.id === entry.taskId ? { ...t, status, updatedAt: now } : t,
    );
  };
  const undoes = decision === "undo" && entry.state === "accepted";
  if (entry.action === "create_task" && decision === "accept") {
    const id = crypto.randomUUID();
    const task = { title: entry.title ?? "", dueDate: null, createdAt: now, updatedAt: now };
    api.tasks = [...api.tasks, { ...EMPTY_TASK, ...task, id }];
    next.taskId = id;
  } else if (entry.action === "create_task" && undoes) {
    api.tasks = api.tasks.filter((t) => t.id !== entry.taskId);
    next.taskId = null;
  } else if (entry.action === "confirm_done" && decision === "accept") setStatus("done");
  else if (entry.action === "confirm_done" && undoes) setStatus("open");
  api.entries = api.entries.map((e) => (e.id === id ? next : e));
  return json(200, { data: next });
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
  client.setQueryData(queryKeys.settings, api.settings);
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
  }
  return { client, Wrapper };
}
