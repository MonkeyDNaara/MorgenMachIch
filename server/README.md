# server/

Server-only code for the Hosted Database & API epic (#298):

- `env/` — validated server environment variables (`getServerEnv()`, #304)
- `db/` — Drizzle client `getDb()` (#304), schema and migrations (#307)
- `services/` — user-scoped service layer (#308), the twin of the removed browser store `lib/db`
- `health.ts` — database check and response body for `/api/health` (#305)
- `api/` — the HTTP layer of `/api/v1` (#455): `handle()` (CSRF checks, session, services, error
  contract), `readJson()`, `ok()` / `created()` / `noContent()` — see `docs/API.md`
- `learning/` — the owner-only proxy to the n8n Daily Learning Agent (#462): `callLearning()`,
  `requireLearningOwner()`, `learningRoute()`
- `auth/` — Neon Auth (#309): `getAuth()` / `getAuthHandler()`, `requireUser()` for Route Handlers, the `/api/auth` rate limiter and `clientIp()` behind Render

Rules: every module starts with `import "server-only"`, and nothing under `features/`,
`components/` or `hooks/` may import from here (ESLint `no-restricted-imports`). Pure business
rules the server needs come from `lib/domain/`.
