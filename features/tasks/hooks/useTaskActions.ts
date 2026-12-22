"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Task } from "@/lib/types";
import { queryKeys } from "@/lib/api/queries";
import {
  createTask,
  deleteTask,
  patchTask,
  reorderTask,
  restoreTask,
  type TaskCreateInput,
  type TaskPatchInput,
} from "@/lib/api/tasks";
import { isBacklogTask, planBacklogReorder } from "@/lib/domain/backlog";
import { applyTaskPatch, revertTaskPatch } from "@/lib/domain/applyTaskPatch";
import { useOptimisticMutation } from "@/hooks/useOptimisticMutation";
import { useToast } from "@/components/ui/ToastProvider";

/**
 * The instant task actions (#550, decision 5 of #314): tick off, skip, snooze, plan, move to a
 * day, reorder, delete and quick add (#551) show their result at once and are undone, with a
 * toast, if the server refuses. Drawer saves are not here — they wait for the server.
 */

const TEMP_ID_PREFIX = "temp-";

/** A quick-added task the server has not answered for yet (#551): it has no real id. */
export const isTempTaskId = (id: string): boolean => id.startsWith(TEMP_ID_PREFIX);

export const STILL_SAVING = "Still saving this task — try again in a moment.";

/** Refuses a change of a task that only exists on screen so far. */
const refuseTemp = (...ids: (string | null)[]): string | null =>
  ids.some((id) => id !== null && isTempTaskId(id)) ? STILL_SAVING : null;

/**
 * The task a create shows until the server answers: the API's defaults, a temporary id and
 * the browser's clock. The server's task replaces it (#314 decision 5).
 */
export function optimisticTask(tempId: string, body: TaskCreateInput, now = new Date()): Task {
  const stamp = now.toISOString();
  return {
    id: tempId,
    title: body.title,
    ...(body.notes ? { notes: body.notes } : {}),
    status: "open",
    priority: body.priority ?? "none",
    dueDate: body.dueDate ?? null,
    allDay: body.allDay ?? false,
    labelIds: body.labelIds ?? [],
    subtasks: (body.subtasks ?? []).map((subtask, index) => ({
      id: `${tempId}-${index}`,
      title: subtask.title,
      done: subtask.done ?? false,
    })),
    seriesId: null,
    completedAt: null,
    sortOrder: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

type CreateVariables = { tempId: string; body: TaskCreateInput };

/**
 * The list with the server's `task` in place of the temporary one. A refetch may have
 * replaced the list in the meantime (the temp task is gone, the real one not there yet):
 * then the task is added, unless the refetch already brought it.
 */
export function swapInCreated(
  tasks: Task[] | undefined,
  tempId: string,
  task: Task,
): Task[] | undefined {
  if (tasks === undefined) return tasks;
  if (tasks.some((t) => t.id === tempId)) return tasks.map((t) => (t.id === tempId ? task : t));
  return tasks.some((t) => t.id === task.id) ? tasks : [...tasks, task];
}

/**
 * Quick add (#551): the task shows at once under a temporary id, which the server's task
 * replaces when it answers; a refused create removes just that task again, with a toast
 * that offers Retry when trying again may help (#564).
 * Returns the task as shown, so the caller can tell where it went. Offline the hook's toast
 * says why nothing was added — callers that keep typed text check `onlineManager` first.
 */
export function useCreateTask(): (body: TaskCreateInput) => Task {
  const client = useQueryClient();
  const { mutate } = useOptimisticMutation<CreateVariables, Task, Task[]>({
    mutationFn: ({ body }) => createTask(body),
    queryKey: queryKeys.tasks,
    apply: (tasks, { tempId, body }) => [...tasks, optimisticTask(tempId, body)],
    rollback: (tasks, { tempId }) => tasks.filter((task) => task.id !== tempId),
    errorMessage: ({ body }) => `Couldn't add “${body.title}”.`,
    retryAction: true,
    onSuccess: (task, { tempId }) =>
      client.setQueryData<Task[]>(queryKeys.tasks, (tasks) => swapInCreated(tasks, tempId, task)),
  });
  return useCallback(
    (body: TaskCreateInput) => {
      const tempId = `${TEMP_ID_PREFIX}${crypto.randomUUID()}`;
      mutate({ tempId, body });
      return optimisticTask(tempId, body);
    },
    [mutate],
  );
}

export type TaskPatchVariables = {
  id: string;
  patch: TaskPatchInput;
  /** Toast text if the server refuses; the API's own message otherwise. */
  errorMessage?: string;
};

/**
 * A patch of one task, shown at once. Patches go out one after another (`serial`, #554), so
 * two quick clicks on the same task reach the server in order and the refetch shows the last.
 */
export function usePatchTask() {
  return useOptimisticMutation<TaskPatchVariables, Task, Task[]>({
    mutationFn: ({ id, patch }) => patchTask(id, patch),
    queryKey: queryKeys.tasks,
    serial: true,
    apply: (tasks, { id, patch }) =>
      tasks.map((task) => (task.id === id ? applyTaskPatch(task, patch) : task)),
    // Only this patch's fields go back, so a waiting later click stays visible (#554).
    rollback: (tasks, { id, patch }, previous) => {
      const before = previous.find((task) => task.id === id);
      if (!before) return tasks;
      return tasks.map((task) => (task.id === id ? revertTaskPatch(task, before, patch) : task));
    },
    refuse: ({ id }) => refuseTemp(id),
    errorMessage: (variables) => variables.errorMessage,
  });
}

/**
 * Deletes a task at once; once the server has it, a toast offers Undo, which brings the same
 * task back (`POST /tasks/{id}/restore`). Mount it where it outlives the drawer that asks.
 * Both wait behind patches still being sent (`serial`, #564), so a delete never overtakes one.
 */
export function useDeleteTask(): (task: Task) => void {
  const { notify } = useToast();
  const restore = useOptimisticMutation<Task, Task, Task[]>({
    mutationFn: (task) => restoreTask(task.id),
    queryKey: queryKeys.tasks,
    serial: true,
    apply: (tasks, task) => (tasks.some((t) => t.id === task.id) ? tasks : [...tasks, task]),
    rollback: (tasks, task) => tasks.filter((t) => t.id !== task.id),
    errorMessage: (task) => `Couldn't bring back “${task.title}”.`,
  });
  const remove = useOptimisticMutation<Task, void, Task[]>({
    mutationFn: (task) => deleteTask(task.id),
    queryKey: queryKeys.tasks,
    serial: true,
    apply: (tasks, task) => tasks.filter((t) => t.id !== task.id),
    // Only this task comes back: other changes may have been made while the delete waited (#564).
    rollback: (tasks, task, previous) => {
      const index = previous.findIndex((t) => t.id === task.id);
      if (index < 0 || tasks.some((t) => t.id === task.id)) return tasks;
      return [...tasks.slice(0, index), previous[index], ...tasks.slice(index)];
    },
    refuse: (task) => refuseTemp(task.id),
    errorMessage: (task) => `Couldn't delete “${task.title}”.`,
    onSuccess: (_data, task) =>
      notify(`Deleted “${task.title}”`, {
        action: { label: "Undo", onAction: () => restore.mutate(task) },
      }),
  });
  const { mutate } = remove;
  return useCallback((task: Task) => mutate(task), [mutate]);
}

type ReorderVariables = { id: string; prevId: string | null; nextId: string | null };

/**
 * The Backlog move (#75) for `SortableTaskCardList`: the new keys are computed like on the
 * server (`planBacklogReorder`) and shown at once. Rejects when the server refuses, so the
 * list drops its own pending order; the toast comes from here.
 */
export function useReorderBacklogTask() {
  const { mutateAsync } = useOptimisticMutation<ReorderVariables, void, Task[]>({
    mutationFn: ({ id, prevId, nextId }) => reorderTask(id, prevId, nextId),
    queryKey: queryKeys.tasks,
    apply: (tasks, { id, prevId, nextId }) => {
      let keys: Map<string, string>;
      try {
        keys = planBacklogReorder(tasks.filter(isBacklogTask), id, prevId, nextId);
      } catch {
        return tasks; // a stale drag: the server answers 422 and the refetch shows the truth
      }
      return tasks.map((task) =>
        keys.has(task.id) ? { ...task, sortOrder: keys.get(task.id) ?? task.sortOrder } : task,
      );
    },
    refuse: ({ id, prevId, nextId }) => refuseTemp(id, prevId, nextId),
    errorMessage: "Couldn't save the new order.",
  });
  return useCallback(
    async (id: string, prevId: string | null, nextId: string | null): Promise<void> => {
      await mutateAsync({ id, prevId, nextId });
    },
    [mutateAsync],
  );
}
