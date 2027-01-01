"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/api/client";
import {
  cancelRun,
  getConversation,
  getRun,
  resetConversation,
  sendMessage,
} from "@/lib/api/manager";
import { invalidateWhenSettled, queryKeys } from "@/lib/api/queries";
import { pollDelay, secondsSince, withResult } from "@/features/manager/lib/managerChat";
import type { ManagerConversation, ManagerRun } from "@/lib/types/manager";

const CHAT = queryKeys.managerChat;

/** The message may have reached the Mac although no good answer came back, or another one runs. */
const mayHaveArrived = (error: unknown) =>
  error instanceof ApiRequestError &&
  (error.status === 0 || error.status === 409 || error.status >= 500);

/**
 * The conversation with the Manager (#632) while the drawer is open. The Mac keeps it, so closing
 * the drawer stops nothing: the next opening loads it again. While a run is going on this asks for
 * that one run, not for the whole conversation.
 */
export function useManagerChat() {
  const client = useQueryClient();
  // Retrying doesn't wake the Mac up; the person sees at once that it is offline.
  const chat = useQuery({
    queryKey: CHAT,
    queryFn: getConversation,
    refetchOnMount: "always",
    networkMode: "always",
    retry: false,
  });
  const runs = chat.data?.runs;
  const running = runs?.find((run) => run.status === "running");

  const poll = useQuery({
    queryKey: [...queryKeys.managerRun, running?.id],
    queryFn: async () => {
      const run = await getRun(running!.id);
      client.setQueryData<ManagerConversation>(CHAT, (current) => withResult(current, run));
      return run;
    },
    enabled: running !== undefined,
    refetchInterval: () =>
      running ? pollDelay(secondsSince(running.startedAt, Date.now())) : false,
    networkMode: "always",
    retry: false,
  });

  // The run that was last seen working, so its end can be told from an old conversation.
  const [watchedId, setWatchedId] = useState(running?.id);
  if (running && running.id !== watchedId) setWatchedId(running.id);
  const ended = running ? undefined : runs?.find((run) => run.id === watchedId);
  const endedId = ended?.id;
  // The Manager may have created tasks.
  useEffect(() => {
    if (endedId) invalidateWhenSettled(client, queryKeys.tasks);
  }, [client, endedId]);

  const send = useMutation({
    mutationFn: async (text: string) => {
      const known = new Set(client.getQueryData<ManagerConversation>(CHAT)?.runs.map((r) => r.id));
      try {
        const { id } = await sendMessage(text);
        // A reload still on its way would not know the new message.
        await client.cancelQueries({ queryKey: CHAT });
        const run: ManagerRun = {
          id,
          text,
          status: "running",
          startedAt: new Date().toISOString(),
        };
        const before = client.getQueryData<ManagerConversation>(CHAT);
        client.setQueryData<ManagerConversation>(CHAT, { runs: [...(before?.runs ?? []), run] });
        if (!before) void client.invalidateQueries({ queryKey: CHAT });
      } catch (error) {
        if (!mayHaveArrived(error)) throw error;
        const now = await client
          .fetchQuery({ queryKey: CHAT, queryFn: getConversation, staleTime: 0, retry: false })
          .catch(() => undefined);
        if (!now?.runs.some((run) => !known.has(run.id) && run.text === text)) throw error;
      }
    },
    networkMode: "always",
  });

  const cancel = useMutation({
    mutationFn: cancelRun,
    networkMode: "always",
    // Also after an error: the run may have ended by itself.
    onSettled: () => client.invalidateQueries({ queryKey: CHAT }),
  });

  const reset = async () => {
    await resetConversation();
    await client.cancelQueries({ queryKey: CHAT });
    client.setQueryData<ManagerConversation>(CHAT, { runs: [] });
  };

  const reload = () => {
    send.reset();
    cancel.reset();
    void chat.refetch();
    if (running) void poll.refetch();
  };

  const loadError = chat.error ?? (running ? poll.error : null);
  return {
    /** undefined until the first load has worked. */
    runs,
    running,
    ended,
    isLoading: chat.isPending,
    /** What is wrong right now, in the API's own words. */
    problem: (send.error ?? cancel.error ?? loadError)?.message,
    /** Set when loading again can help. */
    reload: loadError ? reload : undefined,
    send,
    cancel,
    reset,
  };
}
