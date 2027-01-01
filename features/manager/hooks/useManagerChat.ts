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
import { pollDelay, secondsSince, withResult, withRun } from "@/features/manager/lib/managerChat";
import type { ManagerConversation } from "@/lib/types/manager";

const CHAT = queryKeys.managerChat;

const CONVERSATION = {
  queryKey: CHAT,
  queryFn: getConversation,
  networkMode: "always",
  // Every opening and every look at a run asks the Mac.
  staleTime: 0,
  // Retrying doesn't wake the Mac up; the person sees at once that it is offline.
  retry: false,
} as const;

/** The Mac refused, because another message is still being worked on. */
const isConflict = (error: unknown) => error instanceof ApiRequestError && error.status === 409;

/** The message may have reached the Mac although no good answer came back. */
const mayHaveArrived = (error: unknown) =>
  error instanceof ApiRequestError && (error.status === 0 || error.status >= 500);

/**
 * The conversation with the Manager (#632). The Mac keeps it, so closing the drawer stops nothing:
 * the next opening loads it again. While a run is going on this asks for that one run, not for the
 * whole conversation. Belongs in a component that stays when the drawer closes: a message may still
 * be on its way then. Nothing is asked for while it is not `open`.
 */
export function useManagerChat(open: boolean, onSent: (text: string) => void) {
  const client = useQueryClient();
  const chat = useQuery({ ...CONVERSATION, enabled: open });
  const runs = chat.data?.runs;
  const running = runs?.find((run) => run.status === "running");

  const poll = useQuery({
    queryKey: [...queryKeys.managerRun, running?.id],
    queryFn: async () => {
      const run = await getRun(running!.id);
      client.setQueryData<ManagerConversation>(CHAT, (current) => withResult(current, run));
      return run;
    },
    enabled: open && running !== undefined,
    staleTime: 0,
    refetchInterval: () =>
      running ? pollDelay(secondsSince(running.startedAt, Date.now())) : false,
    networkMode: "always",
    retry: false,
  });

  // The run that was last seen working, so its end can be told from an old conversation.
  const [watchedId, setWatchedId] = useState<string>();
  if (running && running.id !== watchedId) setWatchedId(running.id);
  const ended = running ? undefined : runs?.find((run) => run.id === watchedId);
  const endedId = ended?.id;
  // The Manager may have created tasks.
  useEffect(() => {
    if (endedId) invalidateWhenSettled(client, queryKeys.tasks);
  }, [client, endedId]);

  const send = useMutation({
    mutationFn: async (text: string) => {
      const load = () => client.fetchQuery({ ...CONVERSATION, staleTime: 0 });
      // Without all earlier messages an old one with the same text could pass for this one.
      const now = client.getQueryState<ManagerConversation>(CHAT);
      const isLoaded = now?.status === "success" && now.fetchStatus === "idle";
      const before = (isLoaded && now.data) || (await load());
      const known = new Set(before.runs.map((run) => run.id));
      try {
        const { id } = await sendMessage(text);
        // A reload still on its way would not know the new message.
        await client.cancelQueries({ queryKey: CHAT });
        const startedAt = new Date().toISOString();
        client.setQueryData<ManagerConversation>(CHAT, (current) =>
          withRun(current, { id, text, status: "running", startedAt }),
        );
        setWatchedId(id);
      } catch (error) {
        if (!mayHaveArrived(error) && !isConflict(error)) throw error;
        await client.cancelQueries({ queryKey: CHAT });
        const after = await load().catch(() => undefined);
        const arrived = after?.runs.find((run) => !known.has(run.id) && run.text === text);
        if (!arrived || isConflict(error)) throw error;
        // It may already be over.
        setWatchedId(arrived.id);
      }
    },
    onSuccess: (_, text) => onSent(text),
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

  /** When the drawer closes: what was read isn't said again at the next opening. */
  const leave = () => {
    if (!send.isPending) send.reset();
    if (!running) setWatchedId(undefined);
  };

  const reload = () => {
    if (!send.isPending) send.reset();
    cancel.reset();
    void chat.refetch();
    if (running) void poll.refetch();
  };

  const loadError = chat.error ?? (running ? poll.error : null);
  // Both are settled once the run they are about has ended.
  const sendError = isConflict(send.error) && !running ? null : send.error;
  const cancelError = running && cancel.variables === running.id ? cancel.error : null;
  const error = sendError ?? cancelError ?? loadError;

  // The status line must not say "Online" next to "The Manager is offline", or the other way round.
  const isOffline = error instanceof ApiRequestError && error.code === "manager_offline";
  const isLoading = chat.isPending;
  useEffect(() => {
    if (!open) return;
    const isShownOffline = client.getQueryState(queryKeys.managerStatus)?.status === "error";
    if (isLoading || isOffline === isShownOffline) return;
    void client.invalidateQueries({ queryKey: queryKeys.managerStatus });
  }, [client, open, isLoading, isOffline]);

  return {
    /** undefined until the first load has worked. */
    runs,
    running,
    ended,
    isLoading,
    /** What is wrong right now, in the API's own words. */
    problem: error?.message,
    /** Set when loading again can help. */
    reload: loadError ? reload : undefined,
    send,
    cancel,
    reset,
    leave,
  };
}

export type ManagerChatState = ReturnType<typeof useManagerChat>;
