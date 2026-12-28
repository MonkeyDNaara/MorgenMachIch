// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ResetPasswordForm from "@/features/auth/components/ResetPasswordForm";
import SignInForm from "@/features/auth/components/SignInForm";
import SignUpFlow from "@/features/auth/components/SignUpFlow";
import { clearEmail, handOffEmail } from "@/features/auth/lib/emailHandoff";

const mocks = vi.hoisted(() => ({
  routerReplace: vi.fn(),
  locationReplace: vi.fn(),
  signInEmail: vi.fn(),
  verifyEmail: vi.fn(),
  resetPassword: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: mocks.routerReplace }),
}));
vi.mock("@/features/auth/lib/authClient", () => ({
  authClient: {
    emailOtp: { verifyEmail: mocks.verifyEmail, resetPassword: mocks.resetPassword },
    getSession: mocks.getSession,
    signIn: { email: mocks.signInEmail },
  },
}));

const PASSWORD = "a long enough password";
const saveTimeZone = async () => {};

beforeEach(() => {
  vi.stubGlobal("location", { replace: mocks.locationReplace });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  clearEmail("confirm-email");
  clearEmail("reset-password");
});

/** A client navigation would reuse the cached redirect to /sign-in and hang there. */
async function expectFullLoad(path: string) {
  await waitFor(() => expect(mocks.locationReplace.mock.calls).toEqual([[path]]));
  expect(mocks.routerReplace).not.toHaveBeenCalled();
}

describe("signing in opens the app with a full page load", () => {
  it("after sign-in, on the page the visitor wanted", async () => {
    mocks.signInEmail.mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    render(<SignInForm next="/tasks?view=list" hasNext saveTimeZone={saveTimeZone} />);
    await user.type(screen.getByRole("textbox", { name: "Email" }), "mona@example.com");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await expectFullLoad("/tasks?view=list");
  });

  it("stays on the form when sign-in fails", async () => {
    mocks.signInEmail.mockRejectedValue({ code: "invalid_credentials", status: 401 });
    const user = userEvent.setup();
    render(<SignInForm next="/today" hasNext={false} saveTimeZone={saveTimeZone} />);
    await user.type(screen.getByRole("textbox", { name: "Email" }), "mona@example.com");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(mocks.locationReplace).not.toHaveBeenCalled();
  });

  it("after confirming the email of a new account", async () => {
    handOffEmail("confirm-email", "mona@example.com");
    mocks.verifyEmail.mockResolvedValue({ data: {} });
    mocks.getSession.mockResolvedValue({ data: { user: { id: "u1" } } });
    const user = userEvent.setup();
    const { container } = render(<SignUpFlow saveTimeZone={saveTimeZone} />);
    await user.type(container.querySelector("input")!, "123456");
    await user.click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await expectFullLoad("/today");
  });

  it("after a password reset", async () => {
    handOffEmail("reset-password", "mona@example.com");
    mocks.resetPassword.mockResolvedValue({ data: {} });
    mocks.signInEmail.mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    const { container } = render(<ResetPasswordForm saveTimeZone={saveTimeZone} />);
    await user.type(container.querySelectorAll("input")[1], "123456");
    await user.type(container.querySelector('input[type="password"]')!, PASSWORD);
    await user.click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await expectFullLoad("/today");
  });
});
