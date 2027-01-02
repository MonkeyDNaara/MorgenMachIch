import AppearanceSection from "@/features/theme/components/AppearanceSection";
import InstallSection from "@/features/pwa/components/InstallSection";
import StatsResetPanel from "@/features/settings/components/StatsResetPanel";
import BackupSection from "@/features/settings/components/BackupSection";
import ApiKeysSection from "@/features/settings/components/ApiKeysSection";
import DangerZoneSection from "@/features/settings/components/DangerZoneSection";
import AboutCard from "@/features/settings/components/AboutCard";
import AccountSection from "@/features/auth/components/AccountSection";
import PageHeader from "@/components/ui/PageHeader";

/**
 * /settings — account (sign-in state, sign-out, #445), appearance (theme, #266), installing the app (#82), resetting the stats (#226),
 * backup and restore of the tasks and the owner's training data (#636, #670), API keys for n8n and Claude (#524), a danger zone (delete
 * all data) and an about card. A server component composing the client sections, in line with the other routes' *View components.
 */
export default function SettingsView({ isOwner = false }: { isOwner?: boolean }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <PageHeader
        className="pt-2 pb-2"
        title="Settings"
        meta="Your data lives in your account. Export a backup any time."
      />
      <AccountSection />
      <AppearanceSection />
      <InstallSection />
      <StatsResetPanel />
      <BackupSection isOwner={isOwner} />
      <ApiKeysSection isOwner={isOwner} />
      <DangerZoneSection />
      <AboutCard />
    </div>
  );
}
