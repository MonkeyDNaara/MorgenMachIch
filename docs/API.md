# HTTP API — `/api/v1`

The JSON API of MorgenMachIch (epic #298). The app itself moves onto it with #314; n8n and
Claude use it with API keys (#315). The machine-readable OpenAPI document follows in #311.

Route Handlers live in `app/api/v1/`, the shared code in `server/api/` (`handle()`, error
contract, body parsing, CSRF checks), the request schemas in `lib/types/api.ts`.

## Endpoints

| Method   | Path                                        | Access | Body                                                                             | Success                                                        | Issue |
| -------- | ------------------------------------------- | ------ | -------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----- |
| `GET`    | `/api/v1/settings`                          | read   | —                                                                                | `200 { data: AppSettings }`                                    | #455  |
| `PATCH`  | `/api/v1/settings`                          | write  | `{ statsSince?: string \| null, timeZone?: string }`                             | `200 { data: AppSettings }`                                    | #455  |
| `GET`    | `/api/v1/labels`                            | read   | —                                                                                | `200 { data: Label[] }`                                        | #457  |
| `GET`    | `/api/v1/labels?updatedSince=`              | read   | —                                                                                | `200 { data: { items, deleted }, meta: { cursor } }`           | #457  |
| `POST`   | `/api/v1/labels`                            | write  | `{ name: string, color: LabelColor }`                                            | `201 { data: Label }`                                          | #457  |
| `GET`    | `/api/v1/labels/{id}`                       | read   | —                                                                                | `200 { data: Label }`                                          | #457  |
| `PATCH`  | `/api/v1/labels/{id}`                       | write  | `{ name?: string, color?: LabelColor }`                                          | `200 { data: Label }`                                          | #457  |
| `DELETE` | `/api/v1/labels/{id}`                       | delete | —                                                                                | `204`                                                          | #457  |
| `GET`    | `/api/v1/labels/{id}/usage`                 | read   | —                                                                                | `200 { data: { taskCount: number } }`                          | #457  |
| `POST`   | `/api/v1/labels/ensure`                     | write  | `{ names: string[] }` (1–50)                                                     | `200 { data: { labels: Label[], created: Label[] } }`          | #457  |
| `GET`    | `/api/v1/tasks`                             | read   | —                                                                                | `200 { data: Task[] }`                                         | #458  |
| `GET`    | `/api/v1/tasks?updatedSince=`               | read   | —                                                                                | `200 { data: { items, deleted }, meta: { cursor } }`           | #458  |
| `POST`   | `/api/v1/tasks`                             | write  | `{ title, notes?, priority?, dueDate?, allDay?, labelIds?, subtasks? }`          | `201 { data: Task }`                                           | #458  |
| `GET`    | `/api/v1/tasks/{id}`                        | read   | —                                                                                | `200 { data: Task }`                                           | #458  |
| `PATCH`  | `/api/v1/tasks/{id}`                        | write  | any of `title, notes, status, priority, dueDate, allDay, labelIds, subtasks`     | `200 { data: Task }`                                           | #458  |
| `DELETE` | `/api/v1/tasks/{id}`                        | delete | —                                                                                | `204`                                                          | #458  |
| `POST`   | `/api/v1/tasks/{id}/reorder`                | write  | `{ prevId: string \| null, nextId: string \| null }`                             | `204`                                                          | #458  |
| `GET`    | `/api/v1/exercises`                         | read   | —                                                                                | `200 { data: Exercise[] }`                                     | #508  |
| `GET`    | `/api/v1/exercises?updatedSince=`           | read   | —                                                                                | `200 { data: { items, deleted }, meta: { cursor } }`           | #508  |
| `POST`   | `/api/v1/exercises`                         | write  | `{ name: string, kind?: ExerciseKind }`                                          | `201 { data: Exercise }`                                       | #508  |
| `GET`    | `/api/v1/exercises/{id}`                    | read   | —                                                                                | `200 { data: Exercise }`                                       | #508  |
| `PATCH`  | `/api/v1/exercises/{id}`                    | write  | `{ name?: string, kind?: ExerciseKind }` (at least one)                          | `200 { data: Exercise }`                                       | #508  |
| `DELETE` | `/api/v1/exercises/{id}`                    | delete | —                                                                                | `204`                                                          | #508  |
| `POST`   | `/api/v1/exercises/ensure`                  | write  | `{ names: string[], kind?: ExerciseKind }` (1–50)                                | `200 { data: { exercises: Exercise[], created: Exercise[] } }` | #508  |
| `GET`    | `/api/v1/exercises/{id}/progression?limit=` | read   | — (`limit` 1–50, default 10)                                                     | `200 { data: ProgressionPoint[] }`                             | #509  |
| `GET`    | `/api/v1/workouts?status=`                  | read   | — (`status` `draft \| completed`, optional)                                      | `200 { data: Workout[] }`                                      | #509  |
| `GET`    | `/api/v1/workouts?updatedSince=`            | read   | — (combinable with `status`)                                                     | `200 { data: { items, deleted }, meta: { cursor } }`           | #509  |
| `POST`   | `/api/v1/workouts`                          | write  | `{ date, format, title?, workS?, restS?, rounds?, durationMin?, notes?, sets? }` | `201 { data: Workout }`                                        | #509  |
| `GET`    | `/api/v1/workouts/{id}`                     | read   | —                                                                                | `200 { data: Workout }`                                        | #509  |
| `PATCH`  | `/api/v1/workouts/{id}`                     | write  | any of the create fields (at least one); `sets` replace all sets                 | `200 { data: Workout }`                                        | #509  |
| `DELETE` | `/api/v1/workouts/{id}`                     | delete | —                                                                                | `204`                                                          | #509  |
| `POST`   | `/api/v1/workouts/{id}/complete`            | write  | —                                                                                | `200 { data: Workout }`                                        | #509  |
| `POST`   | `/api/v1/workouts/{id}/reopen`              | write  | —                                                                                | `200 { data: Workout }`                                        | #433  |
| `GET`    | `/api/v1/workouts/{id}/template`            | read   | —                                                                                | `200 { data: WorkoutTemplate }`                                | #509  |

`AppSettings` is `{ id: "app", statsSince: string | null, timeZone?: string }`. Without a saved
row the defaults come back (`statsSince: null`, no `timeZone`); the first `PATCH` must contain
`timeZone`.

`Label` is `{ id, name, color, createdAt }`; `LabelColor` is one of the 12 palette hexes in
`lib/constants/labelColors.ts`. Names are unique per user the way a `#tag` matches them
("Deep work" = "deep-work"): a clash is a `422` with the path `name`. Lists are oldest first.

- **Delete** is a soft delete: the label disappears from every task and series, and those
  tasks and series appear in their changes feeds.
- **Usage** counts the not-deleted tasks that carry the label (the number in the delete dialog).
- **Ensure** returns the labels for `names` in that order, matching existing ones like a
  `#tag` and creating the missing ones with the next unused palette colors (`created` lists the
  new ones). It is idempotent — the way agents set up their labels (see below).
- Unknown or repeated query parameters are a `422` with the parameter name as the path, so a
  typo like `?since=` never returns the full list silently.
- An unknown or another user's `{id}` (also a malformed one) is `404 not_found`.

`Task` is `{ id, title, notes?, status, priority, dueDate, allDay, labelIds, subtasks,
seriesId, createdAt, updatedAt, completedAt, sortOrder }` with `status` `open | done | skipped`,
`priority` `none | low | medium | high` and subtasks `{ id, title, done }`.

- **Create** needs only `title`. Defaults: `priority: "none"`, `dueDate: null`, `allDay: false`,
  `labelIds: []`, `subtasks: []`. Subtasks are `{ title, done? }` — the server assigns the ids.
  `status`, `seriesId`, `sortOrder`, `completedAt` and timestamps are refused (422): a new task is
  open, lands at the bottom of the Backlog, and occurrences belong to their series.
- **Patch** takes any subset. `labelIds` and `subtasks` replace the old lists; a subtask with an
  `id` keeps it, one without gets a new id. `completedAt` is the server's: set when the task
  becomes `done`, kept while it stays done, cleared otherwise.
- `dueDate` is an ISO 8601 datetime with an offset or `Z` (or `null`); answers use `Z`.
- A label id that isn't the user's is `403 forbidden`.
- **Reorder** is the Backlog drag (#75): `prevId` / `nextId` are the tasks shown directly above
  and below the drop position (`null` at the top / bottom). `404` for an unknown task, `422` with
  the path `id` when the task or a neighbour isn't in the Backlog (any more).
- `GET /tasks` (also with `updatedSince`) first generates the series occurrences that are due,
  at most once per local day — a GET with a side effect, on purpose, so a new day's occurrences
  show up.
- No filters besides `updatedSince` in v1; unknown query parameters are a `422`.

**Owner-only routes (#508).** Training belongs to one person: `/api/v1/exercises` (and the
workout routes of #509) answer everyone but the owner — the user id in `LEARNING_OWNER_ID`,
the same as Learn today — with the `404 not_found` of an unknown path, byte for byte. Without
an owner configured they are `404` for everyone. The owner check runs before the query and the
body are read, so a stranger never sees a `422`. The shared request checks of every write
(`415` wrong content type, `403` cross-site) still run first, like on all `/api/v1` routes.

`Exercise` is `{ id, name, kind, createdAt, updatedAt }` with `kind` `strength | bodyweight | cardio` (default `strength`). Names are unique per user the way labels are
("Push-ups" = "pushups"): a clash is a `422` with the path `name`. Lists are oldest first.

- **Delete** is a soft delete: earlier workouts keep their sets with that exercise.
- **Ensure** returns the exercises for `names` in that order and creates the missing ones with
  `kind` — the session view's "Create “…”". Idempotent.
- Unknown query parameters and body fields are a `422`; an unknown, malformed or deleted
  `{id}` is `404`.

`Workout` is `{ id, date, title, format, status, workS, restS, rounds, durationMin, notes,
completedAt, createdAt, updatedAt, sets }` with `date` a local day `YYYY-MM-DD`, `format`
`sets | circuit | emom | flow`, `status` `draft | completed`, and `sets` ordered by round and
position: `{ exerciseId, round, position, reps, weightKg, durationS, distanceM }` (round 1-based,
position 0-based, `weightKg` at most two decimals). Workout routes are owner-only, like exercises.

- **Create** makes a draft. `date` and `format` are required; the other fields default to
  `null`, `sets` to `[]`, and in a set everything but `exerciseId`, `round` and `position`.
  `status`, `completedAt`, ids and timestamps are refused (422). A set may only use the user's
  own, not deleted exercises, and two sets may not share a round and position (422, path `sets`).
- **Patch** takes any subset; given `sets` replace all sets (the autosave sends the whole list).
  An exercise deleted since keeps working where the workout already used it. A completed
  workout stays completed, and the correction shows up in the feed again.
- **Complete** ("Training finished") sets `status: completed` and `completedAt`. Idempotent:
  completing again returns the workout unchanged. **Reopen** (#433) is its Undo: the
  workout is a draft again (`completedAt: null`); a draft stays as it is. No body, but like every `POST` it needs
  `Content-Type: application/json` (else `415`).
- **Template** ("Repeat last training") is an unsaved draft from that workout: `{ title, format,
workS, restS, rounds, sourceWorkoutId, sets }` with `reps: null` and `lastReps` as the hint.
  Nothing is stored; `POST` it when the training starts.
- **Feed:** `?status=completed&updatedSince=<cursor>` is how the daily check-in reads new
  trainings. The cursor lies a few seconds before the read, so an item can come twice — upsert
  by `id`.
- **Progression** is the top set (heaviest, then most reps) of each of the last `limit`
  completed workouts with that exercise, oldest first: `{ workoutId, date, weightKg, reps }`.

## Conventions

### Authentication

Every endpoint needs a signed-in user: the Neon Auth session cookie that the app sets on
sign-in. Without one the answer is `401 unauthorized`; if Neon Auth can't be reached,
`503 auth_unavailable`. API keys for n8n and Claude follow in #315 — each route already
declares the access it needs (`read`, `write`, `delete`); sessions may do everything.

### Success responses

- `200 { "data": … }`, plus `"meta": { … }` where a list needs it (e.g. the changes feed, #456)
- `201 { "data": … }` with a `Location` header on create
- `204` without a body on delete
- Every response is `Cache-Control: no-store`.

### Errors

Every error has the same shape:

```json
{
  "error": {
    "code": "validation",
    "message": "Invalid request body",
    "details": { "issues": [{ "path": "timeZone", "message": "Unknown time zone" }] }
  }
}
```

| Status | `code`                   | When                                                                                     |
| ------ | ------------------------ | ---------------------------------------------------------------------------------------- |
| 400    | `invalid_json`           | The body is empty, not UTF-8 or not valid JSON                                           |
| 401    | `unauthorized`           | No valid session                                                                         |
| 403    | `forbidden`              | The record belongs to someone else, or the credential may not do it                      |
| 403    | `forbidden_origin`       | A write with cookies from another site (see below)                                       |
| 404    | `not_found`              | The record doesn't exist (for this user), or the path is unknown                         |
| 413    | `payload_too_large`      | The body is larger than 1 MB (backup import: 20 MB)                                      |
| 415    | `unsupported_media_type` | `POST` / `PUT` / `PATCH` without `Content-Type: application/json`                        |
| 422    | `validation`             | The body fails the schema or a business rule; `details.issues` lists `{ path, message }` |
| 500    | `internal_error`         | Anything unexpected — no details; the error is in the server log                         |
| 503    | `auth_unavailable`       | Neon Auth is unreachable                                                                 |

`path` is the dotted field path (`subtasks.0.title`); an empty path means the body itself (e.g.
an unknown field). Fields the server owns — `id`, `userId`, `source`, timestamps such as
`completedAt` — are refused with a 422 instead of being ignored.

### Changes feed (`updatedSince`)

n8n and Claude poll "what changed since my last call". The list routes of labels (#457),
tasks (#458) and series (#459) answer `?updatedSince=` with the feed of #456:

```json
{
  "data": { "items": [ … ], "deleted": [{ "id": "…", "deletedAt": "2026-11-27T10:00:00.000Z" }] },
  "meta": { "cursor": "2026-11-27T09:59:55.000Z" }
}
```

- `updatedSince` is an ISO 8601 datetime with an offset or `Z`; anything else — also sending
  it twice — is a `422 validation` with the path `updatedSince`. The cursor always comes from
  the server clock.
- `items` are live rows with `updated_at > updatedSince` (tasks with subtasks and `labelIds`,
  occurrences topped up first); `deleted` are soft-deleted rows, only id and `deletedAt`.
- Send `meta.cursor` as the next `updatedSince`. It lies **5 s before** the request started, so
  a row that committed late is returned again — **upsert by id**, a row may come twice.
- Removing a label from a task (or deleting the label) changes the task, so it appears too.
- **Not covered yet:** a backup import and "delete all data" remove rows for good, without
  `deleted` entries. After either, do a full list. A `410 cursor_too_old` answer follows with
  the purge job (#412).

### Cross-site protection

The session is a cookie, so writes are protected against cross-site requests (CSRF):

- `POST`, `PUT` and `PATCH` need `Content-Type: application/json`.
- A write that carries cookies must come from the app's own origin: browsers send
  `Sec-Fetch-Site: same-origin`; otherwise the `Origin` header must match the host.
- There are no CORS headers: the browser app runs on the same origin, n8n and Claude call
  server-to-server.

## Trying it with curl

Copy the session cookie from the browser (DevTools → Application → Cookies on
morgenmachich.de) into `COOKIE`. Writes also need the `Origin` header, because they carry the
cookie:

```bash
COOKIE='<name>=<value>'

curl -s https://morgenmachich.de/api/v1/settings -H "Cookie: $COOKIE"

curl -s -X PATCH https://morgenmachich.de/api/v1/settings \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"timeZone":"Europe/Berlin"}'
```

Labels, and the changes feed since a cursor:

```bash
curl -s https://morgenmachich.de/api/v1/labels -H "Cookie: $COOKIE"

curl -s 'https://morgenmachich.de/api/v1/labels?updatedSince=2026-12-01T08:00:00Z' \
  -H "Cookie: $COOKIE"

curl -s -X POST https://morgenmachich.de/api/v1/labels \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"name":"errands","color":"<hex from lib/constants/labelColors.ts>"}'

curl -s -X DELETE https://morgenmachich.de/api/v1/labels/<id> \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de"
```

Training (owner only) — the completed workouts since a cursor, a new circuit, finishing it:

```bash
curl -s 'https://morgenmachich.de/api/v1/workouts?status=completed&updatedSince=2026-12-09T20:00:00Z' \
  -H "Cookie: $COOKIE"

curl -s -X POST https://morgenmachich.de/api/v1/workouts \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-10","format":"circuit","title":"Circuit 40/20","workS":40,"restS":20,"rounds":3,
       "sets":[{"exerciseId":"<exercise id>","round":1,"position":0,"reps":12,"weightKg":14}]}'

curl -s -X POST https://morgenmachich.de/api/v1/workouts/<id>/complete \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json"
```

Tasks — create with only a title, finish it, delete it:

```bash
curl -s -X POST https://morgenmachich.de/api/v1/tasks \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"title":"Call mom"}'

curl -s -X PATCH https://morgenmachich.de/api/v1/tasks/<id> \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"status":"done"}'

curl -s -X DELETE https://morgenmachich.de/api/v1/tasks/<id> \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de"
```

The Work Agent sets up its label set once with `ensure` (safe to repeat):

```bash
curl -s -X POST https://morgenmachich.de/api/v1/labels/ensure \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"names":["application","post","job-search","interview","image","feature"]}'
```

Locally, use `http://localhost:3000` for both the URL and the `Origin`.
