import type { Task } from "@/lib/types";
import type { z } from "zod";
import type { TaskPatchBodySchema } from "@/lib/types/api";

/** A `PATCH /api/v1/tasks/{id}` body as the client sends it. */
export type TaskPatchInput = z.input<typeof TaskPatchBodySchema>;

/**
 * What a task looks like after `patch`, the moment it is sent (#550) — the optimistic twin of
 * the server's update: `completedAt` follows `status` like there (set when a task becomes
 * done, kept while it stays done, cleared otherwise). Subtasks are left alone: a subtask
 * change is a drawer save, which waits for the server.
 */
export function applyTaskPatch(task: Task, patch: TaskPatchInput, now: Date = new Date()): Task {
  const status = patch.status ?? task.status;
  return {
    ...task,
    ...patch,
    subtasks: task.subtasks,
    completedAt:
      status !== "done" ? null : task.status === "done" ? task.completedAt : now.toISOString(),
  };
}
