"use client";

import { useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { trackConnection } from "@/lib/api/connection";
import { createQueryClient } from "@/lib/api/queries";
import { useClearOnUserChange } from "@/hooks/useClearOnUserChange";
import { authClient } from "@/features/auth/lib/authClient";

trackConnection();

/** Clears the cache when the signed-in user changes (the auth client syncs across tabs). */
function ClearOnAccountChange() {
  const session = authClient.useSession();
  useClearOnUserChange(session.isPending, session.data?.user?.id ?? null);
  return null;
}

/**
 * The server-data cache of the app shell (#549): one query client per browser tab, created
 * once, so a navigation keeps the loaded lists.
 */
export default function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <ClearOnAccountChange />
      {children}
    </QueryClientProvider>
  );
}
