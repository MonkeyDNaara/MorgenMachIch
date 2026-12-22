// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClientProvider, onlineManager, useQuery } from "@tanstack/react-query";
import OfflineBanner from "@/components/ui/OfflineBanner";
import { trackConnection } from "@/lib/api/connection";
import { createQueryClient } from "@/lib/api/queries";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
});

describe("an app opened while offline (#564)", () => {
  it("shows the banner, sends nothing, and loads by itself once the connection is back", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    trackConnection();
    const load = vi.fn(async () => "Loaded");
    function List() {
      return <p>{useQuery({ queryKey: ["list"], queryFn: load }).data ?? "Loading…"}</p>;
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OfflineBanner />
        <List />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/You're offline/)).toBeTruthy();
    expect(load).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(await screen.findByText("Loaded")).toBeTruthy();
    expect(screen.queryByText(/You're offline/)).toBeNull();
  });

  it("starts online when the browser is online", () => {
    trackConnection();
    expect(onlineManager.isOnline()).toBe(true);
  });
});
