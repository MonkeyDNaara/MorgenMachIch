import type { Metadata } from "next";
import DashboardView from "@/features/dashboard/components/DashboardView";
import NewTaskFromUrl from "@/features/tasks/components/NewTaskFromUrl";
import { isOwner } from "@/server/auth/isOwner";
import { getManagerEnv, isManagerWidgetOn } from "@/server/env";

// A static title; TitleCount (#187) still adds the open-today count in front, app-wide.
export const metadata: Metadata = {
  title: "Dashboard",
};

export default async function DashboardPage() {
  // Decided on the server: for everyone else the rows don't exist and send no request.
  const owner = await isOwner();
  const showManager = owner && isManagerWidgetOn();
  return (
    <>
      <NewTaskFromUrl />
      <DashboardView
        showLearn={owner}
        showTraining={owner}
        showManager={showManager}
        showManagerChat={showManager && getManagerEnv() !== null}
      />
    </>
  );
}
