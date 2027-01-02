import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { withoutControlCharacters, withoutControlOnlyTitles } from "@/lib/domain/controlCharacters";
import { TaskSchema, type Task } from "@/lib/types";
import type { TaskCreateBodySchema } from "@/lib/types/api";
import type { TaskPatchInput } from "@/lib/domain/applyTaskPatch";

/**
 * The task writes of `/api/v1` (#550), next to the reads in `queries.ts`. Bodies are the
 * API's own schemas (`lib/types/api.ts`), so a field the server refuses is a type error here.
 * Control characters, which it refuses too, are removed from every text (#665); a subtask whose
 * title that would empty is not sent.
 */

export type TaskCreateInput = z.input<typeof TaskCreateBodySchema>;
export type { TaskPatchInput };

/** The text of a task body the way it is sent. */
const sendable = <T extends { subtasks?: { title: string }[] }>(body: T): T =>
  withoutControlCharacters(
    body.subtasks ? { ...body, subtasks: withoutControlOnlyTitles(body.subtasks) } : body,
  );

const taskPath = (id: string) => `/api/v1/tasks/${encodeURIComponent(id)}`;

export const createTask = (body: TaskCreateInput): Promise<Task> =>
  apiRequest(TaskSchema, "/api/v1/tasks", { method: "POST", body: sendable(body) });

export const patchTask = (id: string, body: TaskPatchInput): Promise<Task> =>
  apiRequest(TaskSchema, taskPath(id), { method: "PATCH", body: sendable(body) });

export const deleteTask = (id: string): Promise<void> =>
  apiRequest(z.undefined(), taskPath(id), { method: "DELETE" });

/** Undoes `deleteTask`: the same task comes back (Undo in the delete toast). */
export const restoreTask = (id: string): Promise<Task> =>
  apiRequest(TaskSchema, `${taskPath(id)}/restore`, { method: "POST" });

/** The Backlog move (#75) between the visible neighbours (`null` = start / end). */
export const reorderTask = (id: string, prevId: string | null, nextId: string | null) =>
  apiRequest(z.undefined(), `${taskPath(id)}/reorder`, {
    method: "POST",
    body: { prevId, nextId },
  });
