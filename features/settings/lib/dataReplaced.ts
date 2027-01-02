/**
 * Tells the blocks of "Backup and restore" that stored data was replaced (an import) or deleted
 * ("Delete all data"), so a notice about an earlier export is out of date (#670).
 */
export type BackupTopic = "tasks" | "training";

const listeners = new Set<(topics: BackupTopic[]) => void>();

export function announceDataReplaced(...topics: BackupTopic[]): void {
  for (const listener of listeners) listener(topics);
}

/** Calls `onReplaced` when the data of `topic` was replaced or deleted; returns the unsubscribe. */
export function subscribeDataReplaced(topic: BackupTopic, onReplaced: () => void): () => void {
  const listener = (topics: BackupTopic[]) => {
    if (topics.includes(topic)) onReplaced();
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
