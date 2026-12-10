"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import type { ApiKey, ApiKeyCreated } from "@/lib/types/apiKeys";
import { useAccount } from "@/features/auth/hooks/useAccount";
import { useToast } from "@/components/ui/ToastProvider";
import { listApiKeys, revokeApiKey } from "@/features/settings/lib/apiKeysApi";
import {
  SOURCE_LABEL,
  expiryText,
  isExpired,
  lastUsedText,
} from "@/features/settings/lib/apiKeyFormat";
import ApiKeyCreateDialog from "@/features/settings/components/ApiKeyCreateDialog";

type ApiKeysSectionProps = {
  /** The signed-in user is the owner: only then the health scopes are offered. */
  isOwner: boolean;
  fetchImpl?: typeof fetch;
};

type ListState = { status: "loading" } | { status: "error" } | { status: "ready"; keys: ApiKey[] };

/**
 * Settings → API keys (#524): the keys n8n and Claude use instead of a session (#315). Lists
 * them, creates one (shown once) and revokes one after a confirmation, like the danger zone.
 * Only with a session; signed out, it points to sign-in.
 */
export default function ApiKeysSection({ isOwner, fetchImpl = fetch }: ApiKeysSectionProps) {
  const { pending, email } = useAccount();

  return (
    <section
      id="api-keys"
      aria-labelledby="api-keys-heading"
      className="flex scroll-mt-6 flex-col gap-4 surface-panel p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="api-keys-heading" className="font-mono text-eyebrow text-muted uppercase">
          API keys
        </h2>
        <p className="text-xs text-subtle">
          Let n8n or Claude use MorgenMachIch for you. A key does only what its scopes allow, never
          deletes and can be revoked at once.
        </p>
      </div>
      {pending ? (
        <p className="text-sm text-faint">Checking sign-in…</p>
      ) : email ? (
        <KeyManager isOwner={isOwner} fetchImpl={fetchImpl} />
      ) : (
        <p className="text-sm text-subtle">Sign in to create API keys.</p>
      )}
    </section>
  );
}

function KeyManager({ isOwner, fetchImpl }: { isOwner: boolean; fetchImpl: typeof fetch }) {
  const { notify } = useToast();
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [creating, setCreating] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setList({ status: "loading" });
    try {
      setList({ status: "ready", keys: await listApiKeys(fetchImpl) });
    } catch {
      setList({ status: "error" });
    }
  }, [fetchImpl]);

  useEffect(() => {
    // Loading the list is the effect's job; the state it sets comes from the answer.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  function added({ key }: ApiKeyCreated) {
    setList((current) =>
      current.status === "ready" ? { status: "ready", keys: [key, ...current.keys] } : current,
    );
  }

  async function revoke(key: ApiKey) {
    if (revoking) return;
    setRevoking(true);
    setRevokeError(null);
    try {
      await revokeApiKey(key.id, fetchImpl);
      setList((current) =>
        current.status === "ready"
          ? { status: "ready", keys: current.keys.filter((existing) => existing.id !== key.id) }
          : current,
      );
      setConfirmId(null);
      notify(`Key “${key.name}” revoked`);
    } catch {
      setRevokeError("The key could not be revoked. It still works — try again.");
    } finally {
      setRevoking(false);
    }
  }

  return (
    <>
      {list.status === "loading" && <p className="text-sm text-faint">Loading keys…</p>}
      {list.status === "error" && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-error">
            The keys could not be loaded.
          </p>
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-11"
            onClick={() => void load()}
          >
            Try again
          </button>
        </div>
      )}
      {list.status === "ready" &&
        (list.keys.length === 0 ? (
          <p className="text-sm text-subtle">No API keys yet.</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="API keys">
            {list.keys.map((key) => (
              <li key={key.id} className="flex flex-col gap-2 rounded-lg surface-sunken p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="truncate text-body">{key.name}</p>
                    <p className="font-mono text-xs text-subtle">{key.prefix}…</p>
                  </div>
                  {confirmId !== key.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setRevokeError(null);
                        setConfirmId(key.id);
                      }}
                      className="btn btn-outline btn-error btn-sm min-h-11"
                      aria-label={`Revoke ${key.name}`}
                    >
                      Revoke
                    </button>
                  )}
                </div>
                <ul className="flex flex-wrap gap-1" aria-label="Scopes">
                  {key.scopes.map((scope) => (
                    <li key={scope} className="badge badge-ghost badge-sm font-mono">
                      {scope}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-subtle">
                  {SOURCE_LABEL[key.source]} · {lastUsedText(key)} ·{" "}
                  <span className={isExpired(key) ? "text-error" : undefined}>
                    {expiryText(key)}
                  </span>
                </p>
                {confirmId === key.id && (
                  <div className="flex flex-col gap-3 rounded-lg border border-line bg-base-300 p-3">
                    <p className="text-xs text-base-content/70">
                      Revoke <span className="text-base-content">{key.name}</span>? Every request
                      with it fails at once. This can&apos;t be undone.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void revoke(key)}
                        disabled={revoking}
                        className="btn btn-error btn-sm min-h-11"
                      >
                        {revoking ? "Revoking…" : "Yes, revoke"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        disabled={revoking}
                        className="btn btn-ghost btn-sm min-h-11"
                      >
                        Cancel
                      </button>
                    </div>
                    {revokeError && (
                      <p role="alert" className="text-xs text-error">
                        {revokeError}
                      </p>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ))}

      {list.status === "ready" && (
        <div>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="btn btn-outline btn-sm min-h-11 gap-1"
          >
            <KeyRound size={14} />
            New API key
          </button>
        </div>
      )}

      <ApiKeyCreateDialog
        open={creating}
        isOwner={isOwner}
        onCreated={added}
        onClose={() => setCreating(false)}
        fetchImpl={fetchImpl}
      />
    </>
  );
}
