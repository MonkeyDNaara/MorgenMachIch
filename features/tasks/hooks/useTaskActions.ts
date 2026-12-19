"use client";

import { useCallback } from "react";
import type { Task } from "@/lib/types";
import { queryKeys } from "@/lib/api/queries";
import {
  deleteTask,
  patchTask,
  reorderTask,
  restoreTask,
  type TaskPatchInput,
} from "@/lib/api/tasks";
import { isBacklogTask, planBacklogReorder } from "@/lib/domain/backlog";
import { applyTaskPatch } from "@/lib/domain/applyTaskPatch";
import { useOptimisticMutation } from "@/hooks/useOptimisticMutation";
import { useToast } from "@/components/ui/ToastProvider";

/**
 * The instant task actions (#550, decision 5 of #314): tick off, skip, snooze, plan, move to a
 * day, reorder and delete show their result at once and are undone, with a toast, if the
 * server refuses. Drawer saves are not here — they wait for the server.
 */

export type TaskPatchVariables = {
  id: string;
  patch: TaskPatchInput;
  /** Toast text if the server refuses; the API's own message otherwise. */
  errorMessage?: string;
};

/** A patch of one task, shown at once. */
export function usePatchTask() {
  return useOptimisticMutation<TaskPatchVariables, Task, Task[]>({
    mutationFn: ({ id, patch }) => patchTask(id, patch),
    queryKey: queryKeys.tasks,
    apply: (tasks, { id, patch }) =>
      tasks.map((task) => (task.id === id ? applyTaskPatch(task, patch) : task)),
    errorMessage: (variables) => variables.errorMessage,
  });
}

/**
 * Deletes a task at once; once the server has it, a toast offers Undo, which brings the same
 * task back (`POST /tasks/{id}/restore`). Mount it where it outlives the drawer that asks.
 */
export function useDeleteTask(): (task: Task) => void {
  const { notify } = useToast();
  const restore = useOptimisticMutation<Task, Task, Task[]>({
    mutationFn: (task) => restoreTask(task.id),
    queryKey: queryKeys.tasks,
    apply: (tasks, task) => (tasks.some((t) => t.id === task.id) ? tasks : [...tasks, task]),
    errorMessage: (task) => `Couldn't bring back “${task.title}”.`,
  });
  const remove = useOptimisticMutation<Task, void, Task[]>({
    mutationFn: (task) => deleteTask(task.id),
    queryKey: queryKeys.tasks,
    apply: (tasks, task) => tasks.filter((t) => t.id !== task.id),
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
    errorMessage: "Couldn't save the new order.",
  });
  return useCallback(
    async (id: string, prevId: string | null, nextId: string | null): Promise<void> => {
      await mutateAsync({ id, prevId, nextId });
    },
    [mutateAsync],
  );
}
