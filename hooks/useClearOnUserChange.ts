"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Drops every cached answer when the signed-in user changes — sign-out, or another account in
 * the same tab or a second one (#549, decision 9 of #314) — so no data of the previous account
 * stays on screen. The first known user only sets the baseline.
 */
export function useClearOnUserChange(pending: boolean, userId: string | null): void {
  const client = useQueryClient();
  const last = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (pending) return;
    if (last.current !== undefined && last.current !== userId) client.clear();
    last.current = userId;
  }, [pending, userId, client]);
}
