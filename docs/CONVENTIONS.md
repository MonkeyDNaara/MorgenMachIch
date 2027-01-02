# Project Structure & Conventions

This document describes how the codebase is organized and the naming
conventions used throughout, so new code has an obvious home.

## Folder structure

Feature-based, with shared layers underneath (#373). Code for one feature lives in
one folder; code that several features use lives in a shared layer.

```
app/                       # routes only — pages stay thin and render a feature's view
  (app)/                   # route group: everything inside the app shell
    _components/           # private folder (no route): AppNav, BottomTabBar, navItems, AddTaskFab, TitleCount
    layout.tsx             # providers, shell, drawers, palette, toasts
    dashboard/ today/ tasks/ calendar/ labels/ stats/ settings/ offline/   # one page.tsx per route
  (site)/                  # public pages without the app shell: landing (/), /impressum, /datenschutz
  (auth)/                  # sign-in, sign-up, forgot/reset password (#445), noindex, no app shell
  layout.tsx               # root layout — html/body, fonts, theme script, ThemeSync, service worker
  manifest.ts, icon.svg, favicon.ico, apple-icon.png, opengraph-image.jpg   # icons are generated
  globals.css              # DaisyUI themes, --mm-* tokens, surfaces, type scale
features/                  # one folder per feature (see features/README.md)
  <feature>/
    components/            # React components of this feature
    hooks/                 # React hooks of this feature
    lib/                   # pure logic used only by this feature (+ tests next to it)
    types.ts               # optional: types shared inside the feature
  tasks/ series/ backlog/ today/ calendar/ labels/ quick-add/ command-palette/
  stats/ settings/ dnd/ pwa/ theme/ site/ dashboard/ auth/ learning/ manager/
components/
  ui/                      # shared UI building blocks: date-field/, charts/, EmptyState, PageHeader,
                           # StatusPage, LogoMark, ToastProvider, Markdown
hooks/                     # shared hooks: useDismiss, useMediaQuery, useModKey, useRadioGroupKeys
lib/
  types/                   # Zod schemas + inferred types — the single source of truth
  api/                     # the browser's way to /api/v1: apiRequest, query keys, fetchers (#549)
  domain/                  # framework-free business rules shared by UI, data layer and server:
                           # recurrence, backlog, backup, labelNames, orderKey, groupTasksByDate
  date/                    # generic date helpers: parseDate, parseDateOnly, dateField, monthGrid, ...
  charts/                  # chart math for the hand-built SVG charts: scalePoints, barLevels
  markdown/                # parseMarkdown: the safe Markdown subset for LLM text (see components/ui/Markdown)
  constants/               # label palette, priority colors, APP_LOCALE
  styles/                  # class/style helpers: FIELD_FOCUS, FIELD_LABEL, colorChip
  storage/                 # localStorage flags (storedFlag)
  utils/                   # generic helpers without a better home: urlFlag, canonicalHost
  test/                    # test factories, fakeApi
server/                    # server-only code (database client, services) — see server/README.md
assets/brand/              # logo sources (SVG) → `npm run icons`
public/                    # static files; icons/ and site/screens/ are generated, sw.js is git-ignored
scripts/                   # Node scripts: icons, service worker build, screenshots, tests in four time zones
docs/                      # PLANNING.md, CONVENTIONS.md, images/
proxy.ts                   # Next proxy: canonical-host redirect (#396)
instrumentation.ts         # runs once when the server starts (#665)
```

### Layers and import rules

```
app/  →  features/  →  components/ui, hooks/, lib/
                         lib/domain  ←  lib/api, server/
```

- **Shared layers never import features.** `components/`, `hooks/` and `lib/` must not
  import from `features/` or `app/` — enforced by ESLint (`no-restricted-imports`).
- **Client code never imports `server/`** — enforced by the same ESLint rule; server
  modules also start with `import "server-only"`.
- **Features may use other features** where it is a real domain dependency (today and
  calendar render task cards, the palette switches the theme). Keep these few and never
  circular. Logic that two features _and_ the data layer need belongs in `lib/domain`.
- **No barrel files** (`index.ts` that re-exports a folder). Import the file directly:
  `import { TaskCard } from "@/features/tasks/components/card/TaskCard"`. Barrels mix
  client and server modules and defeat tree-shaking in Next.js.
- **Where does new code go?** Used by one feature → that feature. Used by several
  features → `components/ui`, `hooks/` or `lib/`. A business rule the server will need
  → `lib/domain`. A route-only piece → a `_components/` folder next to the route.

## Naming conventions

- **Component files**: PascalCase, one component per file, default export
  matches the filename (`TaskCard.tsx` exports `TaskCard`).
- **Non-component files** (utils, db, types): camelCase (`dateHelpers.ts`,
  `taskRepository.ts`).
- **Route folders**: lowercase, matching the URL segment (`app/(app)/today/`).
- **Feature folders**: kebab-case (`quick-add/`, `command-palette/`).
- **Formatting**: Prettier, see [Formatting](#formatting).
- **Imports**: always use the `@/` path alias instead of relative
  `../../../` chains (already configured in `tsconfig.json`), e.g.
  `import { TaskCard } from "@/features/tasks/components/card/TaskCard"`.
  A test may import the file next to it with `./`.

## Formatting

Prettier formats every file type in the repo (TS/TSX, JS, JSON, CSS, Markdown, YAML) with
`printWidth: 100` (`.prettierrc`; everything else is Prettier's default). It is an exact-pinned
devDependency (#389), so the editor, the scripts and CI use the same version.

- `npm run format` — format everything; `npm run format:check` — check only (CI runs this
  before Lint and fails on any unformatted file)
- VS Code formats on save (`.vscode/settings.json`, Prettier extension recommended in
  `.vscode/extensions.json`)
- Skipped: everything in `.gitignore` (e.g. the generated `public/sw.js`) and `package-lock.json`
  (`.prettierignore`)
- ESLint checks code quality only; `eslint-config-next` has no formatting rules, so the two never
  disagree
- Pure reformatting commits go into `.git-blame-ignore-revs` (full SHA), so blame shows the real
  change; enable it locally with `git config blame.ignoreRevsFile .git-blame-ignore-revs`

## Landing page content

Copy, links, profile and skills of the landing page live in `features/site/lib/content.ts`;
the numbers row ("21 epics, 250+ issues …") in `features/site/lib/stats.ts`. Update the
numbers at every docs sync, rounded down with a "+" so they stay true in between.
The start page of the app is `/dashboard`: the landing links (`SITE_LINKS`), the returning-browser
script (`SKIP_LANDING_SCRIPT`) and the manifest `start_url` all point there; `/today` is only
today's tasks. The manifest `id` stays `/today`, so installed apps keep their identity.
Screenshots in `public/site/screens/` and `app/opengraph-image.jpg` are
generated (`npm run screenshots`, see the README) — never edit or replace them
by hand. Change the preview card in `scripts/og-card.html`. Pages don't set
their own `openGraph` object: it would replace the root layout's, image included.

Legal pages (`/impressum`, `/datenschutz`) are German, `noindex` and built on
`features/site/components/LegalPage.tsx`. Name, address and email live only in
`features/site/lib/legal.ts` — nowhere else on the site. Update `PRIVACY_UPDATED` with
every change to the privacy notice.

## Data layer

Since #314 all data lives in the signed-in account; the browser stores none of it (IndexedDB
and Dexie are gone since #554). `lib/api` is the only place that talks to `/api/v1`:
`apiRequest` checks every answer with a Zod schema and throws `ApiRequestError`, `queries.ts`
holds the query keys and read fetchers, and one fetcher file per entity holds the writes.
Components read through the hooks in `hooks/useServerData.ts` (TanStack Query cache) and write
through `useOptimisticMutation`: the instant result is applied to the cache, rolled back with a
toast when the server refuses, and the list is refetched after the last change. Offline,
changes are refused (no hidden queue). Rules shared with the server (recurrence, backlog order,
label names, backup format) come from `lib/domain`; occurrences are generated on the server.

### Server and database (#304)

- `server/db/client.ts` — `getDb()` returns the Drizzle client (postgres.js over the **pooled**
  `DATABASE_URL`, `prepare: false` for Neon's transaction-mode pooler). Created lazily on the first
  query and cached on `globalThis`, so `next build`, CI and hot reloads never open extra connections.
- `server/env/` — `getServerEnv()` validates the server variables with Zod on first use; errors name
  the variable, never its value. Every new server variable goes into `parseServerEnv` and
  `.env.example`.
- `server/db/schema.ts` — our tables (schema `public`). Migrations live in `server/db/migrations/`,
  are generated with `npm run db:generate` and applied with `npm run db:migrate` over the **direct**
  `DATABASE_URL_UNPOOLED`, on the `dev` branch first. Neon Auth's `neon_auth` schema is never
  migrated by us (`schemaFilter: ["public"]`).
- New columns: add them to `server/db/schema.ts`, run `npm run db:generate`, review the generated SQL,
  commit it with the schema change, then `npm run db:migrate` (dev branch). Never edit an applied
  migration. `schema.test.ts` checks that every field of the `lib/types` schemas has a column.
- New tables with user data: `server/services/userDataCoverage.test.ts` (#648) fails until the table has an
  entry in `COVERAGE` (deleted or kept, counted, in which export) and a row in `fill()`.
- `server/health.ts` + `app/api/health/route.ts` (#305): liveness without the database (Render's
  `healthCheckPath`) and `?db=1` with `select 1`, a look for missing migrations (#607) and a
  timeout; bodies never contain error details or migration names. At most one deep check runs at a
  time, its result is reused for 10 seconds (`createDatabaseCheck()`, #609).
- The timestamps (`when`) in the migration journal must ascend (`journal.test.ts`, #609): Drizzle skips
  a migration that is older than the newest one a database has recorded. If two branches each added
  one, generate the later one again after the merge.
- Every module under `server/` starts with `import "server-only"`, except pure helpers that tests
  import (like `parseServerEnv`).

### Services (#308)

The service layer in `server/services/`. A route builds one object per request:
`services({ db: getDb(), userId, source })` — one function per operation, scoped to the user.

- **User scope:** every query filters by `ctx.userId`; ids from the request (labels on a task, a
  series id) are checked to belong to the same user (`ForbiddenError`). Another user's record looks
  exactly like a missing one (`NotFoundError`).
- `userId` and `source` come from the session or API key, never from the request body.
- **Validation:** inputs are parsed with the `lib/types` Zod schemas (`ValidationError` with the issue
  paths); rows read back are mapped (`server/services/mappers.ts`) and validated with `parseRows`,
  which skips invalid rows with a warning. The warning contains the entity, the row's `id` and the
  `path` and `code` of each issue (`loggableIssues()`, #603), never field values or Zod messages; an
  invalid settings row is logged the same way, without an id.
- **Soft delete:** `delete*` sets `deleted_at` and reads filter it out; a soft delete doesn't fire the
  database cascade, so the service removes link rows itself and bumps `updated_at` of what changed.
  Hard deletes: `deleteAllData` (it keeps the settings row with the time zone), the backup import, the training import (#637),
  the purge, the early removal of deleted rows (#664), and dashboard entries (#674: notes have no undo, decided items are
  trimmed).
- **Label links** (#612): every query that reads `task_labels` or `series_labels` for their labels joins
  `labels` and skips deleted ones. A label deleted while it is being added can leave its link behind until
  the purge; returned, its id would make a backup that the import refuses.
- **Purge** (#412): `purgeDeleted` removes tasks, series and labels 30 days after their deletion (and dashboard entries marked before #674), for
  **all accounts** — the one service without a `userId`. The day's first `GET /api/v1/tasks` starts
  it after the answer (`server/api/dailyPurge.ts`); there is no scheduled job. It gives up
  when a row stays locked for 500 ms, so a user's request wins; after a failure it tries again
  10 minutes later at the earliest. Deleted occurrences
  of an existing series stay until their day is over, or the generator would create them again.
  A new hard delete must also set the reset marker (`markReset`), so the feeds refuse old cursors (dashboard entries have no feed).
- **Limits for deleted rows** (#664): every write that adds to the account calls `trimDeleted` as the **last step of its
  transaction**, a restore doesn't. Nothing may wait for a lock after it: it holds deleted tasks, and with
  another order it deadlocks with a request that deletes a label. It skips locked rows itself. Deleting a series takes the
  account lock too, so a series never gets new tasks after its deletion. Feeds read the reset
  marker after the rows, or a removal in between would be lost.
- **Backup import** (#408) replaces everything in one transaction and gives every row a fresh uuid
  (references rewritten through one map), so the public demo file works for any number of accounts.
- **Transactions** for everything that writes more than one table (`db.transaction`).
- **No parallel queries outside a transaction** (#618): with `Promise.all` each query takes its own pool
  connection, and the limit of 3 requests per user (#609) counts on one per request. Run them one
  after another or in one query; inside a transaction they share its connection.
- **Rules the schema can't enforce** (label names unique per user #405, Backlog order keys #406) take
  a per-user advisory lock (`lockUserScope` in `server/services/shared.ts`) at the start of the
  transaction, so parallel requests run one after another.
- **Read, then write all fields back** (`updateTask`, `updateWorkout`, `completeWorkout`, #601): lock
  the row first (`SELECT … FOR UPDATE`), so parallel changes of different fields are both kept. Lock
  in the same order everywhere, or two requests can deadlock: series label links, series, tasks, task
  label links.
- **Dashboard entries** (#426): every write, the import and delete-all take `DASHBOARD_LOCK` first and
  lock a task after it, never the other way round. An entry's `task_id` has no foreign key. What is kept is limited (`DASHBOARD_MAX`, #674):
  a write that adds entries or text counts under that lock (409), and a decision removes the oldest decided items.
- **Occurrences** (#312) are generated on the server in the user's time zone
  (`lib/domain/occurrencePlan.ts`, `@date-fns/tz` only at the edges): after series writes and
  lazily in `getTasks`, once per local day (checked again after the account lock, so parallel reads
  generate once). Insert with `on conflict do nothing` on
  `(series_id, occurrence_date)` — a deleted occurrence stays a tombstone and is never recreated.
  Editing a series regenerates **in place** (#407): open today-or-later occurrences keep their id;
  dates the new rule drops are soft-deleted, open tombstones on dates it contains are restored.
- **Ids** are uuids: a malformed id is treated like a missing record (`isUuid`), never passed to
  Postgres.
- **Server-owned fields:** `id`, `createdAt`, `updatedAt`, `source` and a task's `completedAt` (set
  when it becomes done) are never taken from the request.
- **Tests** run against PGlite (`server/test/db.ts`): a fresh in-memory Postgres per test file with the
  real migrations and a `neon_auth.user` stand-in; `server-only` is aliased to a stub in Vitest.

### API routes (#310)

Every `/api/v1` Route Handler follows the same pattern (labels #457, tasks #458, series #459,
backup #460); the contract for callers is in `docs/API.md`.

- **One file per path** under `app/api/v1/`, each method one `handle({ access }, fn)` call
  (`server/api/handle.ts`): it runs the CSRF checks, authenticates (session or API key), checks
  `access` and maps every thrown error to the error contract. A route never builds an error
  response itself — it throws (`ValidationError`, `NotFoundError`, `ApiError`, or lets Zod throw).
- **Access:** `read` / `write` / `dashboard:write` for what a key with that scope may do (`dashboard:write`
  also deletes notes, #426), `delete` for every other delete and
  for anything that erases data (backup import), `session` for what a key may never do (training
  writes, key management). Owner-only routes check `requireOwner()` first.
- **Parallel requests** (#609): `handle()` runs at most 3 requests of a user at a time, session and
  API keys together, so one user can't fill the 5 pool connections. Up to 50 more wait in memory
  (`server/api/parallelLimit.ts`), the next one gets a 429. A route that waits long for another
  service and not for the database opts out with `parallelLimit: false` (the learning routes). An answer
  above 64 KB keeps its place until it is sent, at most 120 seconds (`server/api/sending.ts`, #665);
  `server/api/connection.ts` ends the connection then, which a Route Handler can't do itself.
- **Query:** every route calls `readQuery(request, [...allowed])`, also routes without parameters
  (`[]`), so a typo is a 422 instead of being ignored. Feeds use `readFeedQuery()` / `feedOk()`.
- **Body:** `readJson()` (JSON only, 1 MB) and a strict request schema from `lib/types/api.ts`
  (`.strict()`, unknown fields 422; stricter than the domain schema where the API takes outside
  input, e.g. ISO dates with an offset, no control characters #665). `readText()` only for a route that parses the text itself
  (the backup import, 5 MB since #544, and the training import, #637).
- **Responses:** `ok()`, `created()` (with `Location`), `noContent()` from `server/api/json.ts`;
  `Cache-Control: no-store` is set by `handle()`, the security headers globally in `next.config.ts`
  (#533) — not per route.
- **Logging:** errors go through `loggableError()` (`server/db/loggableError.ts`, #534), never the
  raw error: a failed query's params and Postgres `detail` contain user data.
- **Tests:** one `route.test.ts` per resource against PGlite with the real services; it mocks
  `@/server/api/handle` with `createHandler()` and a fake session (and, where access matters, a fake
  key). Cover 401, every 422 / 404 / 403 the route can answer, and the happy path end to end.
- **Docs:** a new route adds its row, its paragraph and a curl example to `docs/API.md` in the same
  PR.

## Types

`lib/types` holds the shared domain schemas (Zod) and their inferred types
(`Task`, `TaskSeries`, `Subtask`, `Label`) as a single source of truth,
defined in issue #19. Everything else imports from there rather than
redeclaring shapes locally.

## Tests

Vitest (#153, set up in #339). Tests live **next to the code they test**
(`features/stats/lib/stats.ts` → `features/stats/lib/stats.test.ts`), import from `vitest`
explicitly (no globals) and use the `@/` alias like the app.

- `npm test` — run once (time zone Europe/Berlin unless `TZ` is set)
- `npm run test:watch` — watch mode while working
- `npm run test:tz` — the whole suite in all four CI time zones
  (Europe/Berlin, America/Los_Angeles, Asia/Kolkata, Pacific/Auckland)
- `npm run test:coverage` — v8 coverage summary (reported, no threshold)

**Time-zone rule:** anything that works with dates builds them from local
parts (`new Date(y, m, d)`), never from `"YYYY-MM-DD"` strings
(`parseDateOnly`) or by adding 24-hour blocks, and pure functions take `now`
as an argument instead of reading the clock. CI runs every test in the four
zones above, so a date bug shows up as a red job.

Pure logic in `lib/` and `features/*/lib/` is tested as plain functions in the default `node`
environment. Component/hook tests opt into jsdom per file with
`// @vitest-environment jsdom`. They use React Testing Library + `user-event`
(`components/ui/date-field/DateField.test.tsx` is the reference): call
`afterEach(cleanup)` (no globals, so no auto-cleanup), fake only `Date`
(`vi.useFakeTimers({ toFake: ["Date"] })`) so user-event's timers still run,
and query by role and accessible name, never by class. Components that read or write server
data run against `lib/test/fakeApi.tsx` (an in-memory `/api/v1` with `failNext` and `hold`);
the server's services and routes are tested against PGlite.
