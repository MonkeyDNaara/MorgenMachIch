import type { Metadata } from "next";
import SignUpFlow from "@/features/auth/components/SignUpFlow";
import { saveTimeZone } from "@/server/auth/actions";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return <SignUpFlow saveTimeZone={saveTimeZone} />;
}
