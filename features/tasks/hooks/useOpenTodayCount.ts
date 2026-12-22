"use client";

import { useTasks } from "@/hooks/useServerData";
import { countOpenToday } from "@/features/tasks/lib/isDueToday";

/**
 * How many open tasks are due today or overdue, from the cached task list (#551):
 * undefined until it has loaded and after a failed load.
 */
export function useOpenTodayCount(): number | undefined {
  const tasks = useTasks().data;
  return tasks ? countOpenToday(tasks) : undefined;
}
