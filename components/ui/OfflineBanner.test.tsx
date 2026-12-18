// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { onlineManager } from "@tanstack/react-query";
import OfflineBanner from "@/components/ui/OfflineBanner";

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe("OfflineBanner (#549)", () => {
  it("appears when the connection drops and goes when it is back", () => {
    onlineManager.setOnline(true);
    render(<OfflineBanner />);
    expect(screen.queryByText(/offline/i)).toBeNull();
    act(() => onlineManager.setOnline(false));
    expect(screen.getByRole("status").textContent).toContain("You're offline");
    act(() => onlineManager.setOnline(true));
    expect(screen.queryByText(/offline/i)).toBeNull();
  });
});
