# MorgenMachIch

[![CI](https://github.com/MonkeyDNaara/MorgenMachIch/actions/workflows/ci.yml/badge.svg)](https://github.com/MonkeyDNaara/MorgenMachIch/actions/workflows/ci.yml)

A to-do app with a card-view task list, a calendar view, custom
labels, and independently-completable recurring tasks. Built as a
portfolio project to demonstrate an AI-assisted ("vibe coded") development
workflow — planned epic-by-epic through GitHub issues, one branch and PR
per issue — while doubling as a to-do app I actually use day to day.

**Live app:** https://morgenmachich.de
_(free-tier Render service in Frankfurt — may take a few seconds to wake up
if it's been idle)_

## Tech stack

- [Next.js](https://nextjs.org) (App Router) + React + TypeScript
- [Tailwind CSS](https://tailwindcss.com) + [DaisyUI](https://daisyui.com)
- [TanStack Query](https://tanstack.com/query) as the client cache for the
  account's data: instant (optimistic) changes with rollback, `lib/api` is
  the only place that talks to `/api/v1`
- [Neon](https://neon.tech) (Postgres, Frankfurt) +
  [Drizzle ORM](https://orm.drizzle.team) over postgres.js for the
  server-side service layer in `server/` (tested with
  [PGlite](https://pglite.dev)); Neon Auth for the accounts
- [Zod](https://zod.dev) — schemas in `lib/types` are the source of truth
  for both compile-time types and runtime validation at the storage
  boundary
- [lucide-react](https://lucide.dev) for icons
- [chrono-node](https://github.com/wanasit/chrono) for natural-language
  date parsing in quick-add (English + German)
- [dnd-kit](https://dndkit.com) for drag & drop (keyboard and touch
  included)
- A hand-written service worker and web app manifest (installable PWA, no
  library); icons generated from the SVG logo with
  [sharp](https://sharp.pixelplumbing.com) (`npm run icons`)
- [Playwright](https://playwright.dev) for the generated landing-page
  screenshots and link-preview image (`npm run screenshots`)
- Deployed on [Render](https://render.com) (Frankfurt) via `render.yaml`
  (Blueprint), on the custom domain `morgenmachich.de`

## Getting started

```bash
npm install
npm run dev
```

The project uses **npm 11.20+** (`engines` with `engine-strict`, #450): Node 22 still ships npm 10,
so install a newer one once with `npm install -g npm@11`. CI and Render run `npx -y npm@11.20.0 ci`.
Dependency install scripts are blocked by npm 11; the reviewed ones are listed in `allowScripts`.

Open [http://localhost:3000](http://localhost:3000) for the landing page; once a browser has
opened the app, `/` goes straight to `/dashboard` (`/?landing` shows the landing page anyway).

### Database

All data lives in Neon Postgres in Frankfurt (Drizzle ORM, epic #298); every app page needs an
account. For local work, copy `.env.example` to `.env.local`, fill in the connection strings of
the Neon `dev` branch, then:

```bash
npm run db:check     # one query against the database, prints the timing
npm run db:generate  # create a migration from server/db/schema.ts
npm run db:migrate   # apply migrations (direct connection)
```

## Tests

Unit tests use [Vitest](https://vitest.dev) and live next to the code they test
(`*.test.ts`). CI runs them in four time zones on every pull request, because
much of the app is local calendar-day math.

```bash
npm test               # run once
npm run test:watch     # watch mode
npm run test:tz        # Europe/Berlin, America/Los_Angeles, Asia/Kolkata, Pacific/Auckland
npm run test:coverage  # coverage summary
```

## Offline & installing

The app is a PWA: it can be installed (Chrome/Edge install icon, iPhone
"Share → Add to Home Screen") and opens even without a connection. A hand-written
service worker (`features/pwa/sw/`, built into `public/sw.js` by `npm run sw`, which runs
before every build) caches the app shell: build files cache-first, pages
network-first with a 3 s timeout, and an offline page for pages not cached yet.
Your tasks live in your account on the server: an open app keeps showing what it has loaded
when the connection drops, a freshly opened one shows them once you're online. Offline,
changes are refused with a banner instead of queued.

The worker is only registered in production builds. To try it locally:

```bash
npm run build && npm run start
```

Then open DevTools → Application → Service workers (status, "Update on
reload"), Cache storage (the `mm-*` caches) and the Network tab's **Offline**
checkbox. Open a few pages, go offline and reload.

## Landing page screenshots

The screenshots on the landing page (`public/site/screens/`, five views in
light and dark) and the link-preview image (`app/opengraph-image.jpg`, from
`scripts/og-card.html`) are made by a script from sample data, so they never
drift from the real app. Regenerate them after any visible design change.

```bash
npx playwright install chromium   # once per machine
npm run build && npm run screenshots
```

The script starts the production build on a free port and captures
`/dashboard`, `/today`, `/tasks`, `/calendar` and `/stats/tasks` at 1280×800 as
WebP files (each well under 150 KB). It needs no account and no database: it
answers `/api/v1` and the session request in the browser, with the data of
`server/test/sampleData.ts` for the current day at 10:00. Owner-only pages and
menu items don't appear.

The run stops, and keeps the old images, when a page shows an error, an
owner-only menu item, or asks for something the script has no answer for. A new
`GET` route that one of these pages needs goes into `buildAnswers` in
`scripts/screenshots.mjs`.

Set `SCREENSHOT_URL=http://localhost:3000` to use a server that is already
running (without `AUTH_REQUIRED` and `LEARNING_OWNER_ID`). Commit the new images
with the change that caused them.

### Site URL

Link previews, canonical links, `/sitemap.xml` and `/robots.txt` need the
public address. It defaults to `https://morgenmachich.de`; set
`NEXT_PUBLIC_SITE_URL` (at build time) for another domain. On Render,
`CANONICAL_HOST` (e.g. `morgenmachich.de`) makes `proxy.ts` send every
request that arrives on another host — the service's own `onrender.com`
address, the old Oregon service — a 308 redirect to the same path on that
host; locally it is unset and nothing redirects. App routes are
`noindex` — only the landing page is meant for search results.

## Health check

```bash
# Liveness — Render's healthCheckPath, never touches the database
curl https://morgenmachich.de/api/health
# → {"status":"ok","version":"0.1.0","commit":"884b8a7"}

# Deep check — `select 1` against Neon and missing migrations (5 s timeout): 200 or 503.
# The result can be up to 10 seconds old
curl https://morgenmachich.de/api/health?db=1
# → {"status":"ok","version":"0.1.0","commit":"884b8a7","db":{"status":"ok","latencyMs":24}}
```

When the deep check answers 503, `db.status` says why:

- `unavailable` — the database can't be reached, or its migration records can't be read. The
  server log has the reason (`[health] database check failed`).
- `migrations_missing` — the deployed code expects a migration that this database hasn't run. The
  server log names it (`[health] missing migrations`); run `npm run db:migrate` against that
  database. A database that is ahead of the code is fine.

The deep check needs no sign-in, so its database load is limited (#609): at most one check runs at a
time, and requests share it and reuse its result, good or bad, for 10 seconds. If a check times out
and its query still hangs, the answer stays `unavailable` without a new query until that one has
ended.

Render only checks liveness, so a database problem never restarts the app; the deep check is
for curl, n8n and monitoring. Neither response contains error details (those go to the server
log), and `/api/health` is exempt from the canonical-host redirect.

## Auth

Login runs on [Neon Auth](https://neon.com/docs/neon-auth/overview) (Better Auth), set up in
`server/auth/` (#309). The browser's auth client talks to `/api/auth/*`, which forwards to Neon
Auth after a rate limit: 10 sign-in or code attempts per IP and per email in 15 minutes, 5
email-sending requests (sign-up, codes, password reset) per hour, 429 with `Retry-After` beyond
that. The client IP is the rightmost `X-Forwarded-For` entry outside private and Cloudflare
networks. The JSON API under `/api/v1` (#310) uses the same session — endpoints, error contract
and curl examples are in [docs/API.md](docs/API.md). With `AUTH_REQUIRED=1`, `proxy.ts` also sends anonymous visitors of the app pages
to `/sign-in?next=…` (#446); it stays unset in production until the app reads its data from the
server (#314). The sign-up form requests the 6-digit code itself right after sign-up: Neon Auth
requires a confirmed email, but its "send a code on sign-up" option is off and not reachable
from the console (if it ever gets turned on, two code emails arrive). Locally, `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET` in `.env.local` point to
the Neon `dev` branch (see `.env.example`).

`package.json` has npm `overrides` for `better-auth` (1.7.14) and `zod` (4.6.7): Neon Auth 0.6.0-beta
pins better-auth 1.7.6 and zod 4.5.4, which have security advisories (#447). Remove the overrides
once `@neondatabase/auth` ships better-auth ≥ 1.7.7 and zod ≥ 4.6.6.

## Learning widget

The Dashboard shows two **Learn cards** (#468, #480), backed by Niko's **Daily Learning
Agent** in n8n: **New** (today's interview topic, a deeper explanation on request, a 3-question
quiz) and **Review** (one topic understood before). Only a passed quiz (2 of 3) marks a topic as
understood; the status (`learning` / `understood`) comes from the agent. n8n runs on Niko's Mac
behind ngrok, so the app calls it **server side** through
`/api/learning/{today,next,deepen,quiz,quiz/answer,review}` (#462, #478, `server/learning/`): the
`X-Api-Key` never reaches the browser.

The routes are **owner only**: everyone except `LEARNING_OWNER_ID` — and everyone while the
three `LEARNING_*` variables are unset — gets a 404, as if the routes didn't exist. When n8n
can't be reached (Mac asleep, ngrok down, timeout after 60 s, a 5xx) they answer
`503 learning_offline`; when n8n answers with JSON that breaks the contract they answer
`502 learning_bad_answer` (#504), so the card shows an error instead of "offline". The routes use the `/api/v1` error contract and CSRF checks
(`docs/API.md`), but they are a personal proxy and not part of the data API.

`GET /api/learning/review` (#478) returns the review of the day: one topic that was understood
before, or `{ empty: true, reason }` as a normal `200` while there is none. n8n writes on the first
call of a day only (`last_reviewed_at`, `times_taught + 1`); later calls the same day just read.
So it is a `GET` with one side effect per day.

The page `/learn` (#467, #481) runs the whole flow for both slots — explanation, quiz, result.
`/learn?slot=review` opens the review; the New | Review switch changes the slot without a reload
(unsent quiz picks are lost on a switch). A passed review ends with "Back to dashboard", never
with "Next topic". A topic stays until it is understood: there is no "New topic" on the card or on
`/learn`, and once it is understood both say "A new topic comes tomorrow." — the agent switches the
topic the next day. It checks the owner on the server (`isLearningOwner()` in `server/learning/`) and shows the normal not-found page to
everyone else, before anything renders and without a request to n8n.
The menu item "Learn" (below the Tasks group, and in the command palette) uses the same check: the app layout
calls `isLearningOwner()` and passes the result to the navigation, which never asks the proxy.

## Manager widget and chat

The **Manager widget** on the dashboard (#427, owner only, `MANAGER_WIDGET=1`) shows what the agents wrote through
`/api/v1/dashboard` ([docs/API.md](./docs/API.md)): "Waiting for you" (finished agent tasks and open checks) and at most 5
suggestions. The dashboard routes are owner-only, and what is kept is limited. The agent only proposes: a decision needs the owner's session, does one action and can be undone. A
dismissed suggestion stays away for 30 days, as long as it is among the newest 500 decisions.

The owner can talk to the **Manager Agent** from the app (#629). Like the learning agent it runs on
Niko's Mac behind n8n and ngrok, and the app calls it **server side** (`server/manager/`, #631). One run
can take 15 minutes, so sending a message only starts it, and the app asks for the result:

| Route                                   | Does                                                    | Answers                                  |
| --------------------------------------- | ------------------------------------------------------- | ---------------------------------------- |
| `POST /api/manager/messages` `{ text }` | starts a run, text up to 4,000 characters               | `202 { id }`, `409` while one is running |
| `GET /api/manager/messages`             | the current conversation, latest 50 messages            | `200 { runs }`                           |
| `DELETE /api/manager/messages`          | new conversation                                        | `204`, `409` while one is running        |
| `GET /api/manager/runs/{id}`            | `running`, `answered` (`answer`) or `failed` (`reason`) | `200`, `404`                             |
| `DELETE /api/manager/runs/{id}`         | cancels the run                                         | `204`, `404`                             |
| `POST /api/manager/suggestions`         | runs the daily suggestions now                          | `202`, `409` while that is running       |
| `GET /api/manager/status`               | newest scheduled run of every kind, without texts       | `200 { runs }`                           |

Every route is **owner only with a session**: anyone else, and everyone while `MANAGER_API_URL` and
`MANAGER_API_KEY` are unset, gets the 404 of an unknown path; API keys get a 403. `503 manager_offline`
means the Mac can't be reached (the message was not accepted as far as the app knows; the conversation
shows if it was), `502 manager_bad_answer` that the answer breaks the contract. The app neither stores
nor logs chat text: the conversation stays on the Mac.

In the app (#632, `features/manager/`) the chat is a drawer, opened from the Manager widget on the
dashboard; it needs `MANAGER_WIDGET=1` **and** both `MANAGER_API_*` variables. Closing it stops nothing:
the next opening loads the conversation again. While a run is going on the app asks for that run every 2 to
10 seconds. The widget's last row shows whether the Mac answers and which scheduled runs failed, and
"Suggest again" starts the daily suggestions; the list pulses until the new one is there. The Manager can create tasks; completing one stays a click.

## Project structure & conventions

See [CONVENTIONS.md](./docs/CONVENTIONS.md) for folder layout and naming rules.

The one-time Prettier reformat is listed in `.git-blame-ignore-revs`, so `git blame`
skips it after `git config blame.ignoreRevsFile .git-blame-ignore-revs` (GitHub does this
automatically).

## Planning

See [PLANNING.md](./docs/PLANNING.md) for the full data model, route map, and
GitHub issue backlog. Decisions and scope get updated there as the
project evolves.

## Status

Built epic by epic — every decision is recorded in [PLANNING.md](./docs/PLANNING.md).

**Done**

- **Tasks & labels:** create/edit/delete in a drawer, subtasks with progress, priorities, colour labels, filters and sorting; a Backlog for tasks without a date, with "Plan for…"
- **Views:** /dashboard with the briefing widgets; /today with an editorial header, day progress and a week preview; /tasks with Tasks, Recurring and Backlog columns; a /calendar month view with projected future occurrences
- **Dashboard briefing** (/dashboard, the start page): Important (urgent high-priority tasks), Yesterday (done vs. due, what was left open) and This week (completions per day, on-time rate, comparison with last week) as a grid of cards, one column on mobile; for the owner also Training, Learn and the Manager widget, where agents suggest and the owner decides
- **Recurring tasks:** daily/weekly/monthly rules (incl. "first Monday"), independent occurrences, pause, edit, three ways to delete a series
- **Natural-language quick-add** (English + German): `Call mom fri 3pm #family !high` or `Gym every mon and thu 6pm until 31 Dec` — live-coloured tokens, ignorable chips, new labels from unknown `#tags`
- **Command palette** (⌘K / Ctrl+K, no library): fuzzy search, page jumps, actions
- **Stats & streaks:** current/best streak, year heatmap, completion charts, label breakdown, on-time rate — hand-built SVG
- **Drag & drop:** manual Backlog order, rescheduling on the calendar and "Coming up", keyboard and move-menu alternatives
- **Design:** own look ("Dawn Tactile" dark / "Dawn Paper" light, System / Light / Dark), keyboard-correct controls, custom date field
- **PWA:** installable, own logo, offline app shell, update toast
- **Landing page** with a live quick-add demo, generated screenshots, Open Graph image, Impressum and privacy notice
- **Quality:** 2600+ Vitest tests in four time zones, Prettier, ESLint layer rules, CI on every pull request
- **Accounts:** sign-up with an emailed code, sign-in, password reset, account in the navigation — Neon Auth, rate-limited; every app page needs an account, and your data follows you to every device (#314)
- **Server layer:** Neon Postgres in Frankfurt, Drizzle schema and migrations, a user-scoped service layer with server-side recurrence, tested against PGlite; `/api/v1` routes for settings, labels, tasks, recurring series, backup export / import and the training data, with changes feeds (`updatedSince`, paged) — documented in [docs/API.md](./docs/API.md)
- **Training** (owner only for now): `/training` holds your own trainings — circuit, EMOM, sets — to create, start and look back on (last 10 sessions), with reps per round and autosave, and an interval timer with a 5 second countdown, beeps, full-page phase colours and a wake lock; `/stats/training` shows sessions, volume and the progress per exercise, a dashboard card the weight and reps per session; a training can be marked as warm-up, then only its minutes count; the training data has its own export and import (a file separate from the backup, replaced as a whole after a safety copy); completed trainings reach the owner's Second Brain through a read-only API key
- **Limits per account:** up to 5,000 tasks, 20,000 subtasks, 500 series, 200 labels, 20,000 labels on tasks and series and 5 MB of text, titles up to 500 and label names up to 100 characters. At a limit new data is refused with a message, everything else keeps working. Recently deleted entries are limited too: above the limits the oldest are removed early. The owner's dashboard entries are limited to 5,000 reviews, learning entries, important items and notes with 5 MB of text, and the newest 500 decisions. An answer above 64 KB counts towards the parallel requests of its user until it is sent, at most 120 seconds, and control characters in titles, notes, label names and dashboard texts are refused. The complete task list, the dashboard entries and the exports are read one at a time with a 60 second limit, and the app says when an export is too large to be imported again
- **API keys** for n8n and Claude: hashed, scoped (`read`, `write`, `health:read`, …), never allowed to delete, rate-limited and revocable at once; created, shown once and revoked in Settings
- **Hosting:** Render in Frankfurt on [morgenmachich.de](https://morgenmachich.de)

**In progress:** Manager Agent on the dashboard (#629): built, the chat stays off in production until its security review (#634). Today Dashboard phase 2 (#419): Apple Health is left.

**Planned:** an OpenAPI spec (#311), automation and a "second brain" with n8n and Claude/Obsidian (#300), feedback & admin (#323), projects with their own backlog (#435).
