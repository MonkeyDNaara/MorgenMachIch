// @vitest-environment jsdom
import { StrictMode, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import SignUpPage from "@/app/(auth)/sign-up/page";
import ForgotPasswordForm from "@/features/auth/components/ForgotPasswordForm";
import SignInForm from "@/features/auth/components/SignInForm";
import { clearEmail } from "@/features/auth/lib/emailHandoff";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  requestPasswordReset: vi.fn(),
  sendVerificationOtp: vi.fn(),
  signInEmail: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/server/auth/actions", () => ({ saveTimeZone: async () => {} }));
vi.mock("@/features/auth/lib/authClient", () => ({
  authClient: {
    emailOtp: {
      requestPasswordReset: mocks.requestPasswordReset,
      sendVerificationOtp: mocks.sendVerificationOtp,
    },
    signIn: { email: mocks.signInEmail },
  },
}));

const ADDRESS = "mona+test@example.com";

/** Renders a page the way Next does: with the query of the URL as `searchParams`. */
async function openPage(page: unknown, query: Record<string, string> = {}) {
  const load = page as (props: { searchParams: Promise<unknown> }) => ReactNode;
  const content = await load({ searchParams: Promise.resolve(query) });
  // Strict Mode runs effects twice, like `next dev`: the address must survive that.
  return render(<StrictMode>{content}</StrictMode>);
}

const emailField = () => screen.getByRole("textbox", { name: "Email" }) as HTMLInputElement;

async function requestReset() {
  mocks.requestPasswordReset.mockResolvedValue({ data: {} });
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);
  await user.type(emailField(), ADDRESS);
  await user.click(screen.getByRole("button", { name: "Send reset code" }));
  cleanup();
}

/** Signs in with an unconfirmed email and asks for a new code; the form stays rendered. */
async function askForNewCode() {
  mocks.signInEmail.mockRejectedValue({ code: "email_not_confirmed", status: 403 });
  const user = userEvent.setup();
  render(<SignInForm next="/today" hasNext={false} saveTimeZone={async () => {}} />);
  await user.type(emailField(), ADDRESS);
  await user.type(screen.getByLabelText("Password"), "a long enough password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await user.click(await screen.findByRole("button", { name: "Send a new code" }));
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  // The hand-over lives in module memory: a failed test must not leak into the next one.
  clearEmail("reset-password");
  clearEmail("confirm-email");
});

describe("password reset keeps the email out of the URL (#565)", () => {
  it("goes to /reset-password without a query and prefills the field", async () => {
    await requestReset();
    expect(mocks.push.mock.calls).toEqual([["/reset-password"]]);

    await openPage(ResetPasswordPage);
    expect(emailField().value).toBe(ADDRESS);
    expect(
      screen.getByText(`If an account exists for ${ADDRESS}, a code is on its way.`),
    ).toBeTruthy();
    expect(screen.getByText(/Resend in/)).toBeTruthy();
  });

  it("hands the address over only once", async () => {
    await requestReset();
    await openPage(ResetPasswordPage);
    cleanup();
    await openPage(ResetPasswordPage);
    expect(emailField().value).toBe("");
  });

  it("is empty and editable without a handed-over address", async () => {
    await openPage(ResetPasswordPage);
    expect(emailField().value).toBe("");
    expect(screen.queryByText(/a code is on its way/)).toBeNull();
    await userEvent.setup().type(emailField(), ADDRESS);
    expect(emailField().value).toBe(ADDRESS);
  });

  it("ignores the email parameter of an old link", async () => {
    await openPage(ResetPasswordPage, { email: "old@example.com" });
    expect(emailField().value).toBe("");
    expect(screen.queryByText(/old@example\.com/)).toBeNull();
  });

  it("hands nothing over when the request fails", async () => {
    mocks.requestPasswordReset.mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);
    await user.type(emailField(), ADDRESS);
    await user.click(screen.getByRole("button", { name: "Send reset code" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    cleanup();

    await openPage(ResetPasswordPage);
    expect(emailField().value).toBe("");
  });
});

describe("confirming an email from sign-in keeps it out of the URL (#565)", () => {
  it("goes to /sign-up without a query and shows the code step", async () => {
    mocks.sendVerificationOtp.mockResolvedValue({ data: {} });
    await askForNewCode();
    expect(mocks.push.mock.calls).toEqual([["/sign-up"]]);
    cleanup();

    await openPage(SignUpPage);
    expect(screen.getByRole("heading", { name: "Check your inbox." })).toBeTruthy();
    expect(screen.getByText(ADDRESS)).toBeTruthy();
  });

  it("hands nothing over when sending the code fails", async () => {
    mocks.sendVerificationOtp.mockRejectedValue(new Error("offline"));
    await askForNewCode();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    cleanup();

    await openPage(SignUpPage);
    expect(screen.getByRole("heading", { name: "Create your account." })).toBeTruthy();
  });

  it("ignores the verify parameter of an old link", async () => {
    await openPage(SignUpPage, { verify: "old@example.com" });
    expect(screen.getByRole("heading", { name: "Create your account." })).toBeTruthy();
    expect(emailField().value).toBe("");
  });

  it("does not open the code step with an address meant for the password reset", async () => {
    await requestReset();
    await openPage(SignUpPage);
    expect(screen.getByRole("heading", { name: "Create your account." })).toBeTruthy();
  });
});
