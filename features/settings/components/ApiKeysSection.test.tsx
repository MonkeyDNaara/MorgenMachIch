// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ApiKeysSection from "@/features/settings/components/ApiKeysSection";
import { keychainCommand } from "@/features/settings/lib/apiKeyFormat";
import type { ApiKey } from "@/lib/types/apiKeys";

const notify = vi.fn();
vi.mock("@/components/ui/ToastProvider", () => ({ useToast: () => ({ notify }) }));

const account = { pending: false, email: "owner@example.test" as string | null };
vi.mock("@/features/auth/hooks/useAccount", () => ({ useAccount: () => account }));

const writeText = vi.fn(async () => undefined);

beforeEach(() => {
  account.pending = false;
  account.email = "owner@example.test";
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  cleanup();
  notify.mockReset();
  writeText.mockClear();
});

const SECRET = `mmi_${"A".repeat(43)}`;

function key(overrides: Partial<ApiKey> = {}): ApiKey {
  return {
    id: "8d0f6c1e-0000-4000-8000-000000000001",
    name: "Weekly sync",
    prefix: "mmi_AbCdEfGh",
    scopes: ["read"],
    source: "n8n",
    createdAt: "2026-12-01T12:00:00.000Z",
    lastUsedAt: null,
    expiresAt: null,
    revokedAt: null,
    ...overrides,
  };
}

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Call = { method: string; path: string; body: unknown };

/** A fake `/api/v1/api-keys`: list, create (or a given error) and revoke. */
function fakeApi(
  keys: ApiKey[],
  options: { createError?: { status: number; code: string; message: string } } = {},
) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    if (method === "GET") return answer(200, { data: keys });
    if (method === "POST") {
      if (options.createError) {
        const { status, code, message } = options.createError;
        return answer(status, { error: { code, message } });
      }
      const created = key({
        id: "8d0f6c1e-0000-4000-8000-000000000002",
        name: body.name,
        scopes: body.scopes,
        source: body.source,
        prefix: SECRET.slice(0, 12),
        expiresAt: body.expiresInDays === null ? null : "2027-12-10T12:00:00.000Z",
      });
      return answer(201, { data: { key: created, secret: SECRET } });
    }
    return answer(200, { data: { ...keys[0], revokedAt: "2026-12-10T12:00:00.000Z" } });
  });
  return { fetchImpl, calls };
}

const dialog = () => screen.getByRole("dialog", { hidden: true });
const inDialog = () => within(dialog());

async function openCreate() {
  fireEvent.click(await screen.findByRole("button", { name: "New API key" }));
}

describe("ApiKeysSection (#524)", () => {
  it("lists the keys with prefix, scopes, user, last use and expiry", async () => {
    const { fetchImpl } = fakeApi([
      key({ scopes: ["read", "write"], lastUsedAt: "2026-12-09T08:00:00.000Z" }),
    ]);
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    const list = await screen.findByRole("list", { name: "API keys" });
    expect(list.textContent).toContain("Weekly sync");
    expect(list.textContent).toContain("mmi_AbCdEfGh…");
    expect(list.textContent).toContain("read");
    expect(list.textContent).toContain("write");
    expect(list.textContent).toContain("n8n · last used 9 Dec 2026 · no expiry");
  });

  it("shows an empty state, and only a sign-in hint when signed out", async () => {
    const { fetchImpl } = fakeApi([]);
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    expect(await screen.findByText("No API keys yet.")).toBeTruthy();
    cleanup();

    account.email = null;
    const signedOut = fakeApi([]);
    render(<ApiKeysSection isOwner fetchImpl={signedOut.fetchImpl} />);
    expect(screen.getByText("Sign in to create API keys.")).toBeTruthy();
    expect(signedOut.fetchImpl).not.toHaveBeenCalled();
  });

  it("creates a key for Claude with health:read and shows it once with copy and the Keychain command", async () => {
    const { fetchImpl, calls } = fakeApi([]);
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    await openCreate();

    // Nothing is pre-checked, and the expiry defaults to one year.
    const boxes = inDialog().getAllByRole("checkbox", { hidden: true });
    expect(boxes).toHaveLength(5);
    expect(boxes.every((box) => !(box as HTMLInputElement).checked)).toBe(true);
    expect(
      (inDialog().getByRole("combobox", { name: "Expires", hidden: true }) as HTMLSelectElement)
        .value,
    ).toBe("365");
    expect(dialog().textContent).toContain("No endpoints yet");

    fireEvent.change(inDialog().getByRole("textbox", { name: "Name", hidden: true }), {
      target: { value: "Improvement Agent" },
    });
    fireEvent.click(inDialog().getByRole("radio", { name: "Claude", hidden: true }));
    fireEvent.click(inDialog().getByRole("checkbox", { name: /^health:read/, hidden: true }));
    fireEvent.click(inDialog().getByRole("button", { name: "Create key", hidden: true }));

    await inDialog().findByRole("heading", { name: "Copy your key now", hidden: true });
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      name: "Improvement Agent",
      scopes: ["health:read"],
      source: "claude",
      expiresInDays: 365,
    });
    expect(dialog().textContent).toContain(SECRET);
    expect(dialog().textContent).toContain("You won't see it again.");
    const command = keychainCommand("Improvement Agent");
    expect(command).toContain("-s morgenmachich-improvement-agent");
    expect(command).not.toContain(SECRET);
    expect(dialog().textContent).toContain(command);
    expect(dialog().textContent).toContain(
      "only a key stored under the same entry name is replaced",
    );

    fireEvent.click(inDialog().getByRole("button", { name: "Copy key", hidden: true }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SECRET));
    fireEvent.click(inDialog().getByRole("button", { name: "Copy command", hidden: true }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(command));

    // The list shows the new key with prefix and scope — never the secret.
    const list = screen.getByRole("list", { name: "API keys" });
    expect(list.textContent).toContain("Improvement Agent");
    expect(list.textContent).toContain(`${SECRET.slice(0, 12)}…`);
    expect(list.textContent).toContain("health:read");
    expect(list.textContent).not.toContain(SECRET);

    // Done closes the dialog; opening it again starts with an empty form, not the secret.
    fireEvent.click(inDialog().getByRole("button", { name: "Done", hidden: true }));
    await openCreate();
    expect(dialog().textContent).not.toContain(SECRET);
    expect(
      (inDialog().getByRole("textbox", { name: "Name", hidden: true }) as HTMLInputElement).value,
    ).toBe("");
  });

  it("does not offer the health and dashboard scopes to someone who is not the owner", async () => {
    const { fetchImpl } = fakeApi([]);
    render(<ApiKeysSection isOwner={false} fetchImpl={fetchImpl} />);
    await openCreate();
    const names = inDialog()
      .getAllByRole("checkbox", { hidden: true })
      .map((box) => box.closest("label")?.textContent ?? "");
    expect(names.some((name) => /^(health|dashboard):/.test(name))).toBe(false);
    expect(names).toHaveLength(2);
  });

  it("checks the form before sending: name, user and at least one scope", async () => {
    const { fetchImpl, calls } = fakeApi([]);
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    await openCreate();
    fireEvent.click(inDialog().getByRole("button", { name: "Create key", hidden: true }));
    expect(dialog().textContent).toContain("Enter a name");
    expect(dialog().textContent).toContain("Choose who uses the key");
    expect(dialog().textContent).toContain("Choose at least one scope");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("shows the API's message when the name is taken or 10 keys exist (409)", async () => {
    const { fetchImpl } = fakeApi([], {
      createError: { status: 409, code: "conflict", message: "A key with this name exists." },
    });
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    await openCreate();
    fireEvent.change(inDialog().getByRole("textbox", { name: "Name", hidden: true }), {
      target: { value: "Weekly sync" },
    });
    fireEvent.click(inDialog().getByRole("radio", { name: "n8n", hidden: true }));
    fireEvent.click(inDialog().getByRole("checkbox", { name: /^read/, hidden: true }));
    fireEvent.click(inDialog().getByRole("button", { name: "Create key", hidden: true }));
    const alert = await inDialog().findByRole("alert", { hidden: true });
    expect(alert.textContent).toBe("A key with this name exists.");
    expect(dialog().textContent).not.toContain("Copy your key now");
  });

  it("revokes a key only after the confirmation and removes it from the list", async () => {
    const { fetchImpl, calls } = fakeApi([key()]);
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Weekly sync" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Revoke Weekly sync" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, revoke" }));
    expect(await screen.findByText("No API keys yet.")).toBeTruthy();
    expect(calls.find((call) => call.method === "DELETE")?.path).toBe(
      "/api/v1/api-keys/8d0f6c1e-0000-4000-8000-000000000001",
    );
    expect(notify).toHaveBeenCalledWith("Key “Weekly sync” revoked");
  });

  it("keeps the key and says so when revoking fails", async () => {
    const { fetchImpl } = fakeApi([key()]);
    fetchImpl.mockImplementation(async (_url, init) =>
      init?.method === "DELETE"
        ? answer(503, { error: { code: "unavailable", message: "Try later." } })
        : answer(200, { data: [key()] }),
    );
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Weekly sync" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, revoke" }));
    expect((await screen.findByRole("alert")).textContent).toContain("It still works");
    expect(screen.getByRole("list", { name: "API keys" }).textContent).toContain("Weekly sync");
    expect(notify).not.toHaveBeenCalled();
  });

  it("offers a retry when the list cannot be loaded", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(answer(503, { error: { code: "unavailable", message: "x" } }))
      .mockResolvedValueOnce(answer(200, { data: [key()] }));
    render(<ApiKeysSection isOwner fetchImpl={fetchImpl} />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect((await screen.findByRole("list", { name: "API keys" })).textContent).toContain(
      "Weekly sync",
    );
  });
});
