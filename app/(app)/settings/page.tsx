import type { Metadata } from "next";
import SettingsView from "@/features/settings/components/SettingsView";
import { isOwner } from "@/server/auth/isOwner";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  // The owner sees the health and dashboard scopes when creating an API key (#524).
  return <SettingsView isOwner={await isOwner()} />;
}
