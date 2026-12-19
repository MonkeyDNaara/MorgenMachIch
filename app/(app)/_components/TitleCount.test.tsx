// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { queryKeys } from "@/lib/api/queries";
import type { Task } from "@/lib/types";
import { makeTask } from "@/lib/test/factories";
import { apiWrapper, createFakeApi } from "@/lib/test/fakeApi";
import TitleCount from "@/app/(app)/_components/TitleCount";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TitleCount on the cached tasks (#551)", () => {
  it("counts today's open tasks and follows changes to the cache at once", async () => {
    const due = new Date().toISOString();
    const api = createFakeApi({
      tasks: [makeTask({ id: "a", dueDate: due }), makeTask({ id: "b", dueDate: due })],
    });
    vi.stubGlobal("fetch", api.fetch);
    const { client, Wrapper } = apiWrapper(api);
    document.title = "Today · MorgenMachIch";
    render(<TitleCount />, { wrapper: Wrapper });
    await waitFor(() => expect(document.title).toBe("(2) Today · MorgenMachIch"));

    act(() =>
      client.setQueryData<Task[]>(queryKeys.tasks, (tasks) =>
        tasks?.map((t) => (t.id === "a" ? { ...t, status: "done" } : t)),
      ),
    );
    await waitFor(() => expect(document.title).toBe("(1) Today · MorgenMachIch"));
  });

  it("writes nothing while the list has not loaded", () => {
    const api = createFakeApi();
    vi.stubGlobal("fetch", api.fetch);
    const { client, Wrapper } = apiWrapper(api);
    client.removeQueries({ queryKey: queryKeys.tasks });
    api.hold();
    document.title = "(5) Today · MorgenMachIch";
    render(<TitleCount />, { wrapper: Wrapper });
    expect(document.title).toBe("(5) Today · MorgenMachIch");
  });
});
