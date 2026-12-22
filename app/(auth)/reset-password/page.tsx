import type { Metadata } from "next";
import AuthCard from "@/features/auth/components/AuthCard";
import ResetPasswordForm from "@/features/auth/components/ResetPasswordForm";
import { saveTimeZone } from "@/server/auth/actions";

export const metadata: Metadata = { title: "Set a new password" };

export default function ResetPasswordPage() {
  return (
    <AuthCard title="Set a new password." description="Enter the code from the email.">
      <ResetPasswordForm saveTimeZone={saveTimeZone} />
    </AuthCard>
  );
}
