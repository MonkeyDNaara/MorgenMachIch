import { z } from "zod";

/**
 * The chat with the Manager Agent (#631): request bodies of `/api/manager/*` and the answers of the
 * script behind the n8n webhook (`manager-chat.py` in the Second Brain). Response schemas drop unknown
 * fields instead of refusing them; request bodies are `.strict()`.
 */

export const MANAGER_TEXT_MAX = 4000;
/** The script cuts answers at 20,000 characters; the limit here only stops something broken. */
const ANSWER_MAX = 50_000;

const IsoDateTimeSchema = z.iso.datetime({ offset: true });

export const ManagerRunIdSchema = z.uuid();

/** `POST /api/manager/messages`. */
export const ManagerMessageBodySchema = z
  .object({ text: z.string().trim().min(1).max(MANAGER_TEXT_MAX) })
  .strict();

/** Why a run has no answer. `sign_in`: the agent's own login on the Mac has expired. */
export const ManagerFailureSchema = z.enum([
  "cancelled",
  "interrupted",
  "timeout",
  "blocked",
  "sign_in",
  "error",
]);
export type ManagerFailure = z.infer<typeof ManagerFailureSchema>;

const runFields = {
  id: ManagerRunIdSchema,
  /** The owner's message. */
  text: z.string(),
  startedAt: IsoDateTimeSchema,
};

/** One message and what became of it; a conversation is a list of these. */
export const ManagerRunSchema = z.discriminatedUnion("status", [
  z.object({ ...runFields, status: z.literal("running") }),
  z.object({
    ...runFields,
    status: z.literal("answered"),
    finishedAt: IsoDateTimeSchema,
    answer: z.string().min(1).max(ANSWER_MAX),
  }),
  z.object({
    ...runFields,
    status: z.literal("failed"),
    finishedAt: IsoDateTimeSchema,
    reason: ManagerFailureSchema,
  }),
]);
export type ManagerRun = z.infer<typeof ManagerRunSchema>;

/** The current conversation, oldest first. */
export const ManagerConversationSchema = z.object({ runs: z.array(ManagerRunSchema) });
export type ManagerConversation = z.infer<typeof ManagerConversationSchema>;

export const ManagerStartedSchema = z.object({ id: ManagerRunIdSchema });
export type ManagerStarted = z.infer<typeof ManagerStartedSchema>;

/** The newest scheduled run of every kind. `ok` is null while it runs. */
export const ManagerStatusSchema = z.object({
  runs: z.array(
    z.object({
      kind: z.enum(["check-in", "job-search", "learning-sync", "portfolio-sync", "suggestions"]),
      startedAt: IsoDateTimeSchema,
      finishedAt: IsoDateTimeSchema.nullable(),
      ok: z.boolean().nullable(),
    }),
  ),
});
export type ManagerStatus = z.infer<typeof ManagerStatusSchema>;
