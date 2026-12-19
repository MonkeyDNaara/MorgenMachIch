import type { Metadata } from "next";
import type { ReactNode } from "react";
import AppNav from "@/app/(app)/_components/AppNav";
import BottomTabBar from "@/app/(app)/_components/BottomTabBar";
import AddTaskFab from "@/app/(app)/_components/AddTaskFab";
import { ToastProvider } from "@/components/ui/ToastProvider";
import OfflineBanner from "@/components/ui/OfflineBanner";
import QueryProvider from "@/app/(app)/_components/QueryProvider";
import TitleCount from "@/app/(app)/_components/TitleCount";
import UpdateToast from "@/features/pwa/components/UpdateToast";
import MarkAppVisited from "@/features/site/components/MarkAppVisited";
import TaskDrawer from "@/features/tasks/components/drawer/TaskDrawer";
import SeriesDrawer from "@/features/series/components/SeriesDrawer";
import OccurrenceSync from "@/features/series/components/OccurrenceSync";
import { TaskDrawerProvider } from "@/features/tasks/components/drawer/TaskDrawerProvider";
import { SeriesDrawerProvider } from "@/features/series/components/SeriesDrawerProvider";
import { CommandPaletteProvider } from "@/features/command-palette/components/CommandPaletteProvider";
import { isOwner } from "@/server/auth/isOwner";
import CommandPalette from "@/features/command-palette/components/CommandPalette";

// The app pages show nothing without local data — keep them out of search
// results (#377). They stay crawlable, so the noindex is seen.
export const metadata: Metadata = { robots: { index: false } };

/**
 * The app shell (#83, moved from the root layout): navigation, FAB,
 * drawers, command palette, toasts, the server-data cache (#549) and the
 * offline banner — and, until #554, everything that reads IndexedDB.
 * The route group `(app)` doesn't change any URL; it only keeps all of
 * this off the landing page.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  // Owner only (#469, #510): decided on the server, so the nav never asks the learning proxy.
  // Learn and Training belong to the same owner (decision 12 of #506).
  const owner = await isOwner();
  return (
    <>
      <MarkAppVisited />
      <OccurrenceSync />
      <QueryProvider>
        {/* Reads the cached task list (#551), so it lives inside the provider. */}
        <TitleCount />
        <ToastProvider>
          <OfflineBanner />
          <UpdateToast />
          <TaskDrawerProvider>
            <SeriesDrawerProvider>
              <CommandPaletteProvider>
                <AppNav isOwner={owner} />
                {/* Below md the BottomTabBar is fixed to the bottom; this padding keeps
                the last content row from hiding behind it. */}
                <main className="min-w-0 flex-1 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-0">
                  {children}
                </main>
                <BottomTabBar isOwner={owner} />
                <AddTaskFab />
                <TaskDrawer />
                <SeriesDrawer />
                <CommandPalette showLearn={owner} />
              </CommandPaletteProvider>
            </SeriesDrawerProvider>
          </TaskDrawerProvider>
        </ToastProvider>
      </QueryProvider>
    </>
  );
}
