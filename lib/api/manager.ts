import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import {
  ManagerConversationSchema,
  ManagerRunSchema,
  ManagerStartedSchema,
  ManagerStatusSchema,
  type ManagerConversation,
  type ManagerRun,
  type ManagerStarted,
  type ManagerStatus,
} from "@/lib/types/manager";

/** The browser's calls of the Manager proxy (#632; the routes are #631, see the README). */

const MESSAGES = "/api/manager/messages";
const runPath = (id: string) => `/api/manager/runs/${encodeURIComponent(id)}`;

export const getConversation = (): Promise<ManagerConversation> =>
  apiRequest(ManagerConversationSchema, MESSAGES);

/** Starts a run and answers at once; `getRun` has the answer when it is ready. */
export const sendMessage = (text: string): Promise<ManagerStarted> =>
  apiRequest(ManagerStartedSchema, MESSAGES, { method: "POST", body: { text } });

export const resetConversation = (): Promise<void> =>
  apiRequest(z.undefined(), MESSAGES, { method: "DELETE" });

export const getRun = (id: string): Promise<ManagerRun> =>
  apiRequest(ManagerRunSchema, runPath(id));

/** Stops a run; one that has ended stays as it is. */
export const cancelRun = (id: string): Promise<void> =>
  apiRequest(z.undefined(), runPath(id), { method: "DELETE" });

export const getManagerStatus = (): Promise<ManagerStatus> =>
  apiRequest(ManagerStatusSchema, "/api/manager/status");

/** Starts the daily suggestions run now; the new lists arrive through the dashboard API. */
export const startSuggestions = (): Promise<null> =>
  apiRequest(z.null(), "/api/manager/suggestions", { method: "POST" });
