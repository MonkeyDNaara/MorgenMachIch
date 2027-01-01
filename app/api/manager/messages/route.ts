import { z } from "zod";
import {
  ManagerConversationSchema,
  ManagerMessageBodySchema,
  ManagerStartedSchema,
} from "@/lib/types/manager";
import { accepted, noContent, ok, readJson } from "@/server/api/json";
import { managerRoute } from "@/server/manager/route";

/** `GET /api/manager/messages` (#631): the current conversation, kept on the Mac. */
export const GET = managerRoute(async ({ call }) =>
  ok(await call({ action: "messages" }, ManagerConversationSchema)),
);

/**
 * `POST /api/manager/messages` `{ text }` (#631): starts a run and answers `202 { id }` at once;
 * the app then asks `GET /api/manager/runs/{id}`. `409` while another one is running.
 */
export const POST = managerRoute(async ({ call, request }) => {
  const { text } = ManagerMessageBodySchema.parse(await readJson(request));
  return accepted(await call({ action: "send", text }, ManagerStartedSchema));
});

/** `DELETE /api/manager/messages` (#631): a new conversation. `409` while a run is going on. */
export const DELETE = managerRoute(async ({ call }) => {
  await call({ action: "reset" }, z.null());
  return noContent();
});
