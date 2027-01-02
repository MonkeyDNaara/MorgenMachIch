"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check, Copy } from "lucide-react";
import {
  API_KEY_NAME_MAX,
  ApiKeyCreateBodySchema,
  type ApiKeyCreated,
  type ApiKeyScope,
  type ApiKeySource,
} from "@/lib/types/apiKeys";
import { ApiKeysRequestError, createApiKey } from "@/features/settings/lib/apiKeysApi";
import {
  SCOPE_INFO,
  SOURCE_LABEL,
  keychainCommand,
  offeredScopes,
} from "@/features/settings/lib/apiKeyFormat";

type Expiry = "90" | "365" | "never";

const EXPIRY_OPTIONS: { value: Expiry; label: string }[] = [
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
];

type ApiKeyCreateDialogProps = {
  open: boolean;
  isOwner: boolean;
  /** Called once the key exists, before the one-time display, so the list can show it. */
  onCreated: (created: ApiKeyCreated) => void;
  onClose: () => void;
  fetchImpl?: typeof fetch;
};

/**
 * "New API key" (#524): name, who uses it, expiry and one checkbox per scope (none
 * pre-checked, none implies another; `OWNER_SCOPES` only for the owner). After creating, the
 * same dialog shows the key once with Copy and the Keychain command. A native modal dialog:
 * focus trapped, Escape closes.
 */
export default function ApiKeyCreateDialog({
  open,
  isOwner,
  onCreated,
  onClose,
  fetchImpl = fetch,
}: ApiKeyCreateDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close?.();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="api-key-dialog-title"
      onClose={onClose}
      className="m-auto w-[min(100%-1.5rem,32rem)] rounded-box bg-base-200 p-0 text-base-content shadow-overlay backdrop:bg-black/50"
    >
      {/* Mounted only while open, so every opening starts with an empty form. */}
      {open && (
        <DialogBody
          isOwner={isOwner}
          onCreated={onCreated}
          onClose={onClose}
          fetchImpl={fetchImpl}
        />
      )}
    </dialog>
  );
}

function DialogBody({
  isOwner,
  onCreated,
  onClose,
  fetchImpl,
}: Omit<ApiKeyCreateDialogProps, "open"> & { fetchImpl: typeof fetch }) {
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);

  return (
    <div className="flex max-h-[85dvh] flex-col gap-5 overflow-y-auto p-5">
      {created ? (
        <OneTimeDisplay created={created} onDone={onClose} />
      ) : (
        <CreateForm
          isOwner={isOwner}
          fetchImpl={fetchImpl}
          onCancel={onClose}
          onCreated={(result) => {
            onCreated(result);
            setCreated(result);
          }}
        />
      )}
    </div>
  );
}

type FieldErrors = Partial<Record<"name" | "source" | "scopes", string>>;

function CreateForm({
  isOwner,
  fetchImpl,
  onCancel,
  onCreated,
}: {
  isOwner: boolean;
  fetchImpl: typeof fetch;
  onCancel: () => void;
  onCreated: (created: ApiKeyCreated) => void;
}) {
  const ids = useId();
  const [name, setName] = useState("");
  const [source, setSource] = useState<ApiKeySource | null>(null);
  const [expiry, setExpiry] = useState<Expiry>("365");
  const [scopes, setScopes] = useState<ApiKeyScope[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggle(scope: ApiKeyScope, on: boolean) {
    setScopes((current) =>
      on ? [...current, scope] : current.filter((existing) => existing !== scope),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setServerError(null);
    const parsed = ApiKeyCreateBodySchema.safeParse({
      name,
      source: source ?? undefined,
      scopes,
      expiresInDays: expiry === "never" ? null : Number(expiry),
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "name" || field === "scopes") next[field] ??= issue.message;
        if (field === "source") next.source ??= "Choose who uses the key";
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      onCreated(await createApiKey(parsed.data, fetchImpl));
    } catch (caught) {
      setServerError(
        caught instanceof ApiKeysRequestError
          ? caught.error.message
          : "The key could not be created. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h2 id="api-key-dialog-title" className="text-title">
          New API key
        </h2>
        <p className="text-xs text-subtle">
          For n8n or Claude. The key can only do what you check here.
        </p>
      </header>

      <label className="flex flex-col gap-1.5 text-sm">
        Name
        <input
          type="text"
          value={name}
          maxLength={API_KEY_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${ids}-name-error` : undefined}
          className="input min-h-11 w-full text-base"
          autoComplete="off"
        />
        {errors.name && (
          <span id={`${ids}-name-error`} className="text-xs text-error">
            {errors.name}
          </span>
        )}
      </label>

      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={errors.source ? `${ids}-source-error` : undefined}
      >
        <legend className="mb-1.5 text-sm">Used by</legend>
        <div className="flex gap-2">
          {(Object.keys(SOURCE_LABEL) as ApiKeySource[]).map((value) => (
            <label
              key={value}
              className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 text-sm has-checked:border-accent"
            >
              <input
                type="radio"
                name={`${ids}-source`}
                value={value}
                checked={source === value}
                onChange={() => setSource(value)}
                className="radio radio-sm"
              />
              {SOURCE_LABEL[value]}
            </label>
          ))}
        </div>
        {errors.source && (
          <span id={`${ids}-source-error`} className="text-xs text-error">
            {errors.source}
          </span>
        )}
      </fieldset>

      <label className="flex flex-col gap-1.5 text-sm">
        Expires
        <select
          value={expiry}
          onChange={(event) => setExpiry(event.target.value as Expiry)}
          className="select min-h-11 w-full text-base"
        >
          {EXPIRY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={errors.scopes ? `${ids}-scopes-error` : undefined}
      >
        <legend className="mb-1.5 text-sm">Scopes</legend>
        {offeredScopes(isOwner).map((scope) => (
          <label
            key={scope}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2 has-checked:border-accent"
          >
            <input
              type="checkbox"
              checked={scopes.includes(scope)}
              onChange={(event) => toggle(scope, event.target.checked)}
              className="checkbox checkbox-sm"
            />
            <span className="flex flex-col">
              <span className="font-mono text-sm">{SCOPE_INFO[scope].label}</span>
              <span
                className={`text-xs ${SCOPE_INFO[scope].planned ? "text-faint" : "text-subtle"}`}
              >
                {SCOPE_INFO[scope].hint}
              </span>
            </span>
          </label>
        ))}
        {errors.scopes && (
          <span id={`${ids}-scopes-error`} className="text-xs text-error">
            {errors.scopes}
          </span>
        )}
      </fieldset>

      {serverError && (
        <p role="alert" className="text-sm text-error">
          {serverError}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
          {busy ? "Creating…" : "Create key"}
        </button>
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function OneTimeDisplay({ created, onDone }: { created: ApiKeyCreated; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h2 id="api-key-dialog-title" className="text-title">
          Copy your key now
        </h2>
        <p className="text-sm text-error">You won&apos;t see it again.</p>
      </header>

      <CopyBlock label={`Key “${created.key.name}”`} value={created.secret} copyLabel="Copy key" />

      <div className="flex flex-col gap-2">
        <p className="text-sm">
          Store it in the macOS Keychain: run this command in the terminal and paste the key at the
          prompt (twice). The entry is named after the key: only a key stored under the same entry
          name is replaced. The key never ends up in your shell history.
        </p>
        <CopyBlock
          label="Keychain command"
          value={keychainCommand(created.key.name)}
          copyLabel="Copy command"
        />
      </div>

      <button type="button" className="btn btn-primary min-h-11" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function CopyBlock({
  label,
  value,
  copyLabel,
}: {
  label: string;
  value: string;
  copyLabel: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-subtle">{label}</span>
      <code className="block rounded-lg surface-sunken p-3 font-mono text-sm break-all select-all">
        {value}
      </code>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="btn btn-outline btn-sm min-h-11 gap-1"
          onClick={() => void copy()}
        >
          {state === "copied" ? <Check size={14} /> : <Copy size={14} />}
          {copyLabel}
        </button>
        <span aria-live="polite" className="text-xs text-subtle">
          {state === "copied" && "Copied"}
          {state === "failed" && "Copy failed — select the text and copy it by hand."}
        </span>
      </div>
    </div>
  );
}
