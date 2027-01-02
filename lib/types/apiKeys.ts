import { z } from "zod";

/**
 * API keys for machines (#315): n8n and Claude use the API with a scoped, revocable key
 * instead of a browser session. Shared by the service, the routes and the settings UI.
 */

/** What a key may do; each scope is granted on its own, none implies another. */
export const API_KEY_SCOPES = [
  "read",
  "write",
  "health:read",
  "health:write",
  "dashboard:write",
] as const;
export const ApiKeyScopeSchema = z.enum(API_KEY_SCOPES);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

/**
 * Scopes only the owner may grant: health data (decision 3, #315) and the dashboard entries, whose
 * routes are owner-only (#673).
 */
export const OWNER_SCOPES: readonly ApiKeyScope[] = [
  "health:read",
  "health:write",
  "dashboard:write",
];

/** Who uses a key; rows the key writes carry it as their `source`. */
export const ApiKeySourceSchema = z.enum(["n8n", "claude"]);
export type ApiKeySource = z.infer<typeof ApiKeySourceSchema>;

export const API_KEY_NAME_MAX = 60;
/** Active (not revoked, not expired) keys a user may hold. */
export const API_KEY_ACTIVE_MAX = 10;
/** Expiry choices in days; `null` = never. */
export const API_KEY_EXPIRY_DAYS = [90, 365] as const;

/** `mmi_` + 43 base64url characters (32 random bytes). */
export const API_KEY_PATTERN = /^mmi_[A-Za-z0-9_-]{43}$/;
/** Characters of the key the list shows to recognise it. */
export const API_KEY_PREFIX_LENGTH = 12;

const isoDate = z.iso.datetime({ offset: true });

/** A key as the API returns it — never the hash or the secret. */
export const ApiKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(ApiKeyScopeSchema),
  source: ApiKeySourceSchema,
  createdAt: isoDate,
  lastUsedAt: isoDate.nullable(),
  expiresAt: isoDate.nullable(),
  revokedAt: isoDate.nullable(),
});
export type ApiKey = z.infer<typeof ApiKeySchema>;

/** `POST /api/v1/api-keys`. */
export const ApiKeyCreateBodySchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name").max(API_KEY_NAME_MAX),
    scopes: z
      .array(ApiKeyScopeSchema)
      .min(1, "Choose at least one scope")
      .max(ApiKeyScopeSchema.options.length)
      .refine((scopes) => new Set(scopes).size === scopes.length, "Each scope only once"),
    source: ApiKeySourceSchema,
    expiresInDays: z
      .union([z.literal(API_KEY_EXPIRY_DAYS[0]), z.literal(API_KEY_EXPIRY_DAYS[1]), z.null()])
      .default(365),
  })
  .strict();
export type ApiKeyCreateBody = z.infer<typeof ApiKeyCreateBodySchema>;

/** The create answer: the key and its secret, which is shown this once. */
export const ApiKeyCreatedSchema = z.object({ key: ApiKeySchema, secret: z.string() });
export type ApiKeyCreated = z.infer<typeof ApiKeyCreatedSchema>;
