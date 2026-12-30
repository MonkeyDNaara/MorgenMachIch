// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SideDrawer, { leaveOpenDrawer, useDrawerForm } from "@/components/ui/SideDrawer";
import { stubModalDialogs } from "@/lib/test/modalDialogs";

afterEach(cleanup);

beforeAll(stubModalDialogs);

function Harness({ initialFocus }: { initialFocus: "field" | "dialog" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <SideDrawer
        open={open}
        onClose={() => setOpen(false)}
        label="Edit task"
        initialFocus={initialFocus}
      >
        <button type="button">Close</button>
        <div data-autofocus>
          <input aria-label="Title" />
        </div>
      </SideDrawer>
    </>
  );
}

describe("SideDrawer (#440)", () => {
  it("opens as a modal dialog and focuses the marked field", async () => {
    render(<Harness initialFocus="field" />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog", { name: "Edit task" }) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  });

  it("focuses the dialog itself when asked to", async () => {
    render(<Harness initialFocus="dialog" />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("closes on a backdrop click and unmounts its content", async () => {
    render(<Harness initialFocus="dialog" />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    fireEvent.mouseDown(dialog);
    expect(dialog.open).toBe(false);
    expect(screen.queryByLabelText("Title")).toBeNull();
  });

  it("closes when the dialog closes itself (Escape → close event)", async () => {
    render(<Harness initialFocus="dialog" />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    act(() => dialog.close());
    expect(screen.queryByLabelText("Title")).toBeNull();
  });

  it("ignores a mousedown inside the content", async () => {
    const onClose = vi.fn();
    render(
      <SideDrawer open onClose={onClose} label="x" initialFocus="dialog">
        <p>Body</p>
      </SideDrawer>,
    );
    fireEvent.mouseDown(screen.getByText("Body"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open when the close event of the last closing arrives late (#626)", async () => {
    render(<Harness initialFocus="dialog" />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    fireEvent(dialog, new Event("close"));
    expect(dialog.open).toBe(true);
    expect(screen.getByLabelText("Title")).toBeTruthy();
  });
});

function Form({ busy, then }: { busy: boolean; then?: () => void }) {
  const [title, setTitle] = useState("");
  const requestClose = useDrawerForm({ dirty: title !== "", busy });
  return (
    <>
      <input aria-label="Title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <button type="button" onClick={() => requestClose(then)}>
        Cancel
      </button>
    </>
  );
}

describe("SideDrawer with unsaved changes (#626)", () => {
  const onClose = vi.fn();
  const then = vi.fn();
  afterEach(() => vi.resetAllMocks());

  const ui = (busy: boolean) => (
    <SideDrawer open onClose={onClose} label="Edit task" initialFocus="dialog">
      <Form busy={busy} then={then} />
    </SideDrawer>
  );
  const drawer = () => screen.getByRole("dialog", { name: "Edit task" }) as HTMLDialogElement;
  const question = () => screen.queryByRole("dialog", { name: "Discard changes?" });
  const type = () => userEvent.type(screen.getByLabelText("Title"), "Call mom");
  /** Escape: the browser asks with a cancelable "cancel" event, then closes the dialog. */
  const pressEscape = () => {
    const cancel = new Event("cancel", { cancelable: true });
    fireEvent(drawer(), cancel);
    if (!cancel.defaultPrevented) act(() => drawer().close());
  };
  const ways: [string, () => void][] = [
    ["a button of the form", () => fireEvent.click(screen.getByText("Cancel"))],
    ["Escape", pressEscape],
    ["the backdrop", () => fireEvent.mouseDown(drawer())],
    ["an Escape the page isn't asked about", () => act(() => drawer().close())],
  ];

  it.each(ways)("asks before closing by %s", async (_way, leave) => {
    render(ui(false));
    await type();
    leave();
    expect(question()).toBeTruthy();
    expect(drawer().open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(question()).toBeNull();
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Call mom");
    expect(onClose).not.toHaveBeenCalled();

    leave();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(ways)("closes at once by %s when nothing changed", async (_way, leave) => {
    render(ui(false));
    await type();
    await userEvent.clear(screen.getByLabelText("Title"));
    leave();
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(ways)("stays open without a question by %s while saving", async (_way, leave) => {
    const { rerender } = render(ui(false));
    await type();
    rerender(ui(true));
    leave();
    expect(question()).toBeNull();
    expect(drawer().open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves the focus to the question on a backdrop click", async () => {
    render(ui(false));
    await type();
    // false = default prevented, so the browser doesn't move the focus to the page.
    expect(fireEvent.mouseDown(drawer())).toBe(false);
    expect(fireEvent.mouseDown(screen.getByLabelText("Title"))).toBe(true);
  });

  /** A drawer that really closes; `then` finds it closed. */
  function Closing({ busy = false }: { busy?: boolean }) {
    const [open, setOpen] = useState(true);
    return (
      <SideDrawer
        open={open}
        onClose={() => setOpen(false)}
        label="Edit task"
        initialFocus="dialog"
      >
        <Form busy={busy} then={then} />
      </SideDrawer>
    );
  }

  it("goes on to the next step only after Discard, once the drawer is closed", async () => {
    render(<Closing />);
    then.mockImplementation(() => expect(screen.queryByRole("dialog")).toBeNull());
    await type();
    fireEvent.click(screen.getByText("Cancel"));
    expect(then).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(then).toHaveBeenCalledTimes(1);
  });

  it("forgets the next step after Keep editing", async () => {
    render(<Closing />);
    await type();
    act(() => leaveOpenDrawer(then));
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await userEvent.clear(screen.getByLabelText("Title"));
    pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(then).not.toHaveBeenCalled();
  });

  it("asks when something on top of the drawer leaves it", async () => {
    render(<Closing />);
    await type();
    act(() => leaveOpenDrawer(then));
    expect(question()).toBeTruthy();
    expect(then).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(then).toHaveBeenCalledTimes(1);
    // Closed now, so nothing is asked anymore.
    act(() => leaveOpenDrawer(then));
    expect(then).toHaveBeenCalledTimes(2);
  });

  it("takes the focus back when the place it came from is gone", async () => {
    render(<Closing />);
    await type();
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => leaveOpenDrawer(then));
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(document.activeElement).toBe(drawer());
  });

  it("isn't left while it saves", () => {
    render(<Closing busy />);
    act(() => leaveOpenDrawer(then));
    expect(drawer().open).toBe(true);
    expect(then).not.toHaveBeenCalled();
  });

  it("lets the browser warn before a reload only while something would be lost", async () => {
    const reload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { unmount } = render(ui(false));
    expect(reload()).toBe(false);
    await type();
    expect(reload()).toBe(true);
    await userEvent.clear(screen.getByLabelText("Title"));
    expect(reload()).toBe(false);
    await type();
    unmount();
    expect(reload()).toBe(false);
  });
});
