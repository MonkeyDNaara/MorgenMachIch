// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, onlineManager, type QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiRequestError } from "@/lib/api/client";
import { createQueryClient } from "@/lib/api/queries";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { useOptimisticMutation } from "@/hooks/useOptimisticMutation";

type Item = { id: string; done: boolean };
const KEY = ["items"];
let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}

/** A toggle with the result applied at once; `mutationFn` decides how the server answers. */
function useToggle(mutationFn: (id: string) => Promise<unknown>) {
  return useOptimisticMutation<string, unknown, Item[]>({
    mutationFn,
    queryKey: KEY,
    apply: (items, id) =>
      items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
  });
}

const cached = () => client.getQueryData<Item[]>(KEY);

beforeEach(() => {
  client = createQueryClient();
  client.setQueryData<Item[]>(KEY, [{ id: "a", done: false }]);
  onlineManager.setOnline(true);
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe("useOptimisticMutation (#549)", () => {
  it("shows the change before the server answers", async () => {
    let answer!: () => void;
    const mutationFn = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useToggle(mutationFn), { wrapper });
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(cached()).toEqual([{ id: "a", done: true }]));
    expect(mutationFn).toHaveBeenCalledWith("a", expect.anything());
    act(() => answer());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("puts the old state back and says why when the server refuses", async () => {
    const mutationFn = vi.fn(async () => {
      throw new ApiRequestError(500, "internal", "Something went wrong on our side.");
    });
    const { result } = renderHook(() => useToggle(mutationFn), { wrapper });
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached()).toEqual([{ id: "a", done: false }]);
    expect(screen.getByRole("status").textContent).toContain("Something went wrong on our side.");
  });

  it("shows the server's reason for a conflict instead of the caller's text (#657)", async () => {
    const message = "Your account is full: at most 5,000 tasks.";
    const { result } = renderHook(
      () =>
        useOptimisticMutation<string>({
          mutationFn: async () => {
            throw new ApiRequestError(409, "conflict", message);
          },
          queryKey: KEY,
          errorMessage: "Couldn't add “Call mom”.",
        }),
      { wrapper },
    );
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(screen.getByRole("status").textContent).toContain(message);
  });

  it("changes nothing offline and says so", async () => {
    onlineManager.setOnline(false);
    const mutationFn = vi.fn(async () => undefined);
    const { result } = renderHook(() => useToggle(mutationFn), { wrapper });
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mutationFn).not.toHaveBeenCalled();
    expect(cached()).toEqual([{ id: "a", done: false }]);
    expect(screen.getByRole("status").textContent).toContain("You're offline");
  });

  it("refetches the list and the extra lists afterwards", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(
      () =>
        useOptimisticMutation<string>({
          mutationFn: async () => undefined,
          queryKey: ["series"],
          invalidate: [["tasks"]],
        }),
      { wrapper },
    );
    act(() => result.current.mutate("s1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["series"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["tasks"] });
  });

  it("ends with the last of two quick clicks", async () => {
    const mutationFn = vi.fn(async () => undefined);
    const { result } = renderHook(() => useToggle(mutationFn), { wrapper });
    act(() => {
      result.current.mutate("a");
      result.current.mutate("a");
    });
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(2));
    expect(cached()).toEqual([{ id: "a", done: false }]);
  });

  it("refetches once, after the last of two overlapping changes (#550)", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    let finishFirst!: () => void;
    const mutationFn = vi
      .fn<(id: string) => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = () => resolve(1))))
      .mockImplementationOnce(async () => 2);
    const { result } = renderHook(() => useToggle(mutationFn), { wrapper });
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(1));
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(client.isMutating({ mutationKey: KEY })).toBe(1));
    expect(spy).not.toHaveBeenCalled();
    act(() => finishFirst());
    await waitFor(() => expect(client.isMutating({ mutationKey: KEY })).toBe(0));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("with `serial`, shows both clicks at once but sends the second after the first (#554)", async () => {
    const answers: (() => void)[] = [];
    const mutationFn = vi.fn(() => new Promise<void>((resolve) => answers.push(resolve)));
    const { result } = renderHook(
      () =>
        useOptimisticMutation<string, unknown, Item[]>({
          mutationFn,
          queryKey: KEY,
          serial: true,
          apply: (items, id) =>
            items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
        }),
      { wrapper },
    );
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(1));
    act(() => result.current.mutate("a"));
    // The second click shows at once, but its request waits for the first answer.
    await waitFor(() => expect(cached()).toEqual([{ id: "a", done: false }]));
    expect(mutationFn).toHaveBeenCalledTimes(1);
    act(() => answers[0]());
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(2));
    act(() => answers[1]());
    await waitFor(() => expect(client.isMutating()).toBe(0));
  });

  it("with `serial`, a refused first change keeps the waiting second change visible (#554)", async () => {
    client.setQueryData<Item[]>(KEY, [
      { id: "a", done: false },
      { id: "b", done: false },
    ]);
    const answers: { resolve: () => void; reject: (e: Error) => void }[] = [];
    const mutationFn = vi.fn(
      () => new Promise<void>((resolve, reject) => answers.push({ resolve, reject })),
    );
    const { result } = renderHook(
      () =>
        useOptimisticMutation<string, unknown, Item[]>({
          mutationFn,
          queryKey: KEY,
          serial: true,
          apply: (items, id) =>
            items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
          rollback: (items, id, previous) =>
            items.map((item) =>
              item.id === id ? (previous?.find((p) => p.id === id) ?? item) : item,
            ),
        }),
      { wrapper },
    );
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(1));
    act(() => result.current.mutate("b"));
    await waitFor(() => expect(cached()?.find((i) => i.id === "b")?.done).toBe(true));
    act(() => answers[0].reject(new ApiRequestError(403, "forbidden", "Not yours.")));
    await waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(2));
    // "a" is back, the waiting "b" still shows its change.
    expect(cached()).toEqual([
      { id: "a", done: false },
      { id: "b", done: true },
    ]);
    act(() => answers[1].resolve());
    await waitFor(() => expect(client.isMutating()).toBe(0));
  });

  it("takes the toast text from the variables", async () => {
    const { result } = renderHook(
      () =>
        useOptimisticMutation<string>({
          mutationFn: async () => {
            throw new ApiRequestError(500, "internal", "Server broke");
          },
          queryKey: KEY,
          errorMessage: (id) => `Couldn't change ${id}.`,
        }),
      { wrapper },
    );
    act(() => result.current.mutate("a"));
    expect(await screen.findByText("Couldn't change a.")).toBeTruthy();
  });

  it("after a timeout, names the change, says to check and offers no Retry (#564)", async () => {
    const { result } = renderHook(
      () =>
        useOptimisticMutation<string>({
          mutationFn: async () => {
            throw new ApiRequestError(0, "timeout", "Check whether your change was saved.");
          },
          queryKey: KEY,
          errorMessage: "Couldn't change it.",
          retryAction: true,
        }),
      { wrapper },
    );
    act(() => result.current.mutate("a"));
    expect(
      await screen.findByText("Couldn't change it. Check whether your change was saved."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    act(() => screen.getByRole("button", { name: "OK" }).click());
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
