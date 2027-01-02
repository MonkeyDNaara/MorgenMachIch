import { Upload } from "lucide-react";
import type { AccountWriteError } from "@/features/settings/lib/accountWriteError";

/** What the two restores on /settings share: the tasks (#162) and the training data (#637). */

/**
 * A styled label instead of the native file button, whose text follows the browser language
 * ("Datei auswählen") (#240). A new `inputKey` lets the same file be chosen again.
 */
export function ImportFilePicker({
  label,
  hint,
  inputKey,
  onChange,
}: {
  label: string;
  hint: string;
  inputKey: number;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="btn btn-sm cursor-pointer gap-1.5 border-0 bg-base-300 shadow-raised-sm has-[:focus-visible]:shadow-focus">
        <Upload size={14} />
        {label}
        <input
          key={inputKey}
          type="file"
          accept=".json,application/json"
          onChange={onChange}
          className="sr-only"
        />
      </label>
      <span className="font-mono text-meta text-subtle">{hint}</span>
    </div>
  );
}

export function RejectedFile({ fileName, errors }: { fileName: string; errors: string[] }) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-error/40 bg-error/5 p-3"
    >
      <p className="text-xs font-medium text-error">
        Couldn&apos;t import {fileName} — nothing was changed.
      </p>
      <ProblemList items={errors} />
    </div>
  );
}

export function ImportError({ error }: { error: AccountWriteError }) {
  return (
    <div role="alert" className="flex flex-col gap-1 text-xs text-error">
      <p>{error.message}</p>
      {error.details.length > 0 && <ProblemList items={error.details} />}
    </div>
  );
}

function ProblemList({ items }: { items: string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-base-content/70">
      {items.map((message, index) => (
        <li key={index}>{message}</li>
      ))}
    </ul>
  );
}
