import TaskBackupBlock from "@/features/settings/components/TaskBackupBlock";
import TrainingBackupBlock from "@/features/settings/components/TrainingBackupBlock";

/**
 * "Backup and restore" on /settings (#670): export and restore of the same data next to each other,
 * one block for the tasks and one for the owner's training data.
 */
export default function BackupSection({ isOwner = false }: { isOwner?: boolean }) {
  return (
    <section aria-labelledby="backup-and-restore" className="flex flex-col gap-4 surface-panel p-4">
      <h2 id="backup-and-restore" className="font-mono text-eyebrow text-muted uppercase">
        Backup and restore
      </h2>
      <TaskBackupBlock isOwner={isOwner} />
      {isOwner && <TrainingBackupBlock />}
    </section>
  );
}
