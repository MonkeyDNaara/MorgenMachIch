"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";

type SideDrawerProps = {
  open: boolean;
  /** Called on Escape, a backdrop click and when the dialog closes itself — after the question if
   * the form inside has unsaved changes. */
  onClose: () => void;
  /** Accessible name of the dialog, e.g. "Edit task". */
  label: string;
  /**
   * Where focus goes on open: "field" = the input inside the element marked
   * `data-autofocus` (e.g. the title of a new task), "dialog" = the dialog
   * itself, so screen readers announce it and no on-screen keyboard opens.
   */
  initialFocus: "field" | "dialog";
  children: ReactNode;
};

/** `dirty`: something would be lost on closing. `busy`: a save or delete is on its way. */
type FormState = { dirty: boolean; busy: boolean };

type RequestClose = (then?: () => void) => void;

type DrawerFormContextValue = {
  report: (state: FormState) => void;
  requestClose: RequestClose;
};

const CLEAN: FormState = { dirty: false, busy: false };

/** How to leave the drawer that is open right now; null when none is. */
let openDrawer: RequestClose | null = null;

/**
 * For what can run on top of an open drawer, like a command of the palette (#626): closes the
 * drawer first, after "Discard changes?" if needed, then runs `then`. While the drawer saves
 * nothing happens. Without an open drawer `then` runs right away.
 */
export function leaveOpenDrawer(then: () => void) {
  if (openDrawer) openDrawer(then);
  else then();
}

const DrawerFormContext = createContext<DrawerFormContextValue | null>(null);

/**
 * For the form inside a SideDrawer (#626): tells the drawer whether something would be lost, and
 * has the browser warn before the tab is closed or reloaded meanwhile. Returns what every "leave
 * without saving" control calls: it closes the drawer and runs `then`, after "Discard changes?"
 * if needed. After a save or delete call the drawer's own `onClose` instead.
 */
export function useDrawerForm({ dirty, busy }: FormState): RequestClose {
  const drawer = useContext(DrawerFormContext);
  if (!drawer) throw new Error("useDrawerForm must be used within a SideDrawer");
  const { report, requestClose } = drawer;

  useEffect(() => {
    report({ dirty, busy });
    return () => report(CLEAN);
  }, [report, dirty, busy]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return requestClose;
}

/**
 * Right-side slide-over for the task and series forms (#440), built on a
 * native <dialog> opened with showModal() — like the command palette — so
 * the browser provides what the old <aside aria-modal> only promised:
 * focus trapped inside, the page behind inert, Escape to close and focus
 * back on whatever opened it. The dialog stays mounted; its content only
 * while open, so every opening starts with a fresh form.
 *
 * With unsaved changes every way out asks first (#626), see `useDrawerForm`.
 *
 * Popovers inside (date picker, tag suggestions) must call
 * `preventDefault()` on their Escape keydown, so Escape closes only them.
 */
export default function SideDrawer({
  open,
  onClose,
  label,
  initialFocus,
  children,
}: SideDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const form = useRef<FormState>(CLEAN);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  // The open "Discard changes?" with what comes after it.
  const [question, setQuestion] = useState<{ then?: () => void } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      const field =
        initialFocus === "field"
          ? dialog.querySelector<HTMLElement>("[data-autofocus] input, [data-autofocus] textarea")
          : null;
      (field ?? dialog).focus();
    }
    if (!open) {
      if (dialog.open) dialog.close();
      // Only now: `then` may open this drawer again, and that needs a fresh form.
      const then = afterClose.current;
      afterClose.current = undefined;
      then?.();
    }
  }, [open, initialFocus]);

  const report = useCallback((state: FormState) => {
    form.current = state;
  }, []);

  const leave = useCallback<RequestClose>(
    (then) => {
      afterClose.current = then;
      onClose();
    },
    [onClose],
  );

  const requestClose = useCallback<RequestClose>(
    (then) => {
      // While saving the form stays, so a refused save doesn't take the changes with it.
      if (form.current.busy) return;
      if (form.current.dirty) setQuestion({ then });
      else leave(then);
    },
    [leave],
  );

  // After "Keep editing" the browser gives the focus back to where it was. If that is gone (the
  // palette's field), it would land on the page behind the drawer.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || question || !dialog) return;
    if (!dialog.contains(document.activeElement)) dialog.focus();
  }, [open, question]);

  useEffect(() => {
    if (!open) return;
    openDrawer = requestClose;
    return () => {
      openDrawer = null;
    };
  }, [open, requestClose]);

  const context = useMemo(() => ({ report, requestClose }), [report, requestClose]);

  function handleClosed() {
    const dialog = dialogRef.current;
    // The event comes a moment after closing: by then the drawer may be open again.
    if (!open || !dialog || dialog.open) return;
    // Browsers let a repeated Escape close a dialog without asking the page (no "cancel" event).
    if (form.current.dirty || form.current.busy) dialog.showModal();
    requestClose();
  }

  return (
    <>
      <dialog
        ref={dialogRef}
        aria-label={label}
        tabIndex={-1}
        onCancel={(event) => {
          if (!form.current.dirty && !form.current.busy) return;
          event.preventDefault();
          requestClose();
        }}
        onClose={handleClosed}
        // The dialog has no padding and its content fills it, so a mousedown
        // on the dialog element itself is a click on the backdrop.
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget) return;
          // Otherwise the click takes the focus from "Keep editing" again.
          event.preventDefault();
          requestClose();
        }}
        className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-full max-w-md overflow-hidden border-0 border-l border-line bg-base-200 p-0 text-base-content shadow-overlay outline-none backdrop:bg-scrim"
      >
        {open && (
          <DrawerFormContext.Provider value={context}>
            <div className="flex h-full flex-col gap-6 p-6">{children}</div>
          </DrawerFormContext.Provider>
        )}
      </dialog>
      <ConfirmDialog
        open={open && question !== null}
        title="Discard changes?"
        text="Your changes haven't been saved."
        cancelLabel="Keep editing"
        confirm={{ label: "Discard", busy: "Discarding…" }}
        onConfirm={async () => {
          setQuestion(null);
          leave(question?.then);
        }}
        errorText={() => "Couldn't close the form. Try again."}
        onClose={() => setQuestion(null)}
      />
    </>
  );
}
