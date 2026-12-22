// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createQueryClient } from "@/lib/api/queries";
import { useClearOnUserChange } from "@/hooks/useClearOnUserChange";

afterEach(cleanup);

function setup(initial: { pending: boolean; userId: string | null }) {
  const client: QueryClient = createQueryClient();
  client.setQueryData(["tasks"], [{ id: "t1" }]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook((props) => useClearOnUserChange(props.pending, props.userId), {
    wrapper,
    initialProps: initial,
  });
  return { client, rerender: hook.rerender, tasks: () => client.getQueryData(["tasks"]) };
}

describe("useClearOnUserChange (#549)", () => {
  it("keeps the data while the session loads and for the same user", () => {
    const { rerender, tasks } = setup({ pending: true, userId: null });
    rerender({ pending: false, userId: "u1" });
    rerender({ pending: false, userId: "u1" });
    expect(tasks()).toEqual([{ id: "t1" }]);
  });

  it("drops the data on sign-out", () => {
    const { rerender, tasks } = setup({ pending: false, userId: "u1" });
    rerender({ pending: false, userId: null });
    expect(tasks()).toBeUndefined();
  });

  it("drops the data when another account signs in", () => {
    const { client, rerender, tasks } = setup({ pending: false, userId: "u1" });
    rerender({ pending: false, userId: null });
    client.setQueryData(["tasks"], [{ id: "x" }]);
    rerender({ pending: false, userId: "u2" });
    expect(tasks()).toBeUndefined();
  });
});
