// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LoadError from "@/components/ui/LoadError";

afterEach(cleanup);

describe("LoadError (#549)", () => {
  it("names the reason and tries again on click", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <LoadError message="No connection. Check the network and try again." onRetry={onRetry} />,
    );
    expect(screen.getByRole("alert").textContent).toContain("No connection.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
