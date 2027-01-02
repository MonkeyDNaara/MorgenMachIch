# HTTP API — `/api/v1`

The JSON API of MorgenMachIch (epic #298). The app itself moves onto it with #314; n8n and
Claude use it with API keys (#315). The machine-readable OpenAPI document follows in #311.

Route Handlers live in `app/api/v1/`, the shared code in `server/api/` (`handle()`, error
contract, body parsing, CSRF checks), the request schemas in `lib/types/api.ts`.

## Endpoints

| Method   | Path                                        | Access          | Body                                                                                      | Success                                                              | Issue |
| -------- | ------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ----- |
| `GET`    | `/api/v1/settings`                          | read            | —                                                                                         | `200 { data: AppSettings }`                                          | #455  |
| `PATCH`  | `/api/v1/settings`                          | write           | `{ statsSince?: string \| null, timeZone?: string }`                                      | `200 { data: AppSettings }`                                          | #455  |
| `GET`    | `/api/v1/labels`                            | read            | —                                                                                         | `200 { data: Label[] }`                                              | #457  |
| `GET`    | `/api/v1/labels?updatedSince=`              | read            | —                                                                                         | `200 { data: { items, deleted }, meta: { cursor, hasMore, next? } }` | #457  |
| `POST`   | `/api/v1/labels`                            | write           | `{ name: string, color: LabelColor }`                                                     | `201 { data: Label }`                                                | #457  |
| `GET`    | `/api/v1/labels/{id}`                       | read            | —                                                                                         | `200 { data: Label }`                                                | #457  |
| `PATCH`  | `/api/v1/labels/{id}`                       | write           | `{ name?: string, color?: LabelColor }`                                                   | `200 { data: Label }`                                                | #457  |
| `DELETE` | `/api/v1/labels/{id}`                       | delete          | —                                                                                         | `204`                                                                | #457  |
| `GET`    | `/api/v1/labels/{id}/usage`                 | read            | —                                                                                         | `200 { data: { taskCount: number } }`                                | #457  |
| `POST`   | `/api/v1/labels/ensure`                     | write           | `{ names: string[] }` (1–50)                                                              | `200 { data: { labels: Label[], created: Label[] } }`                | #457  |
| `GET`    | `/api/v1/tasks`                             | read            | —                                                                                         | `200 { data: Task[] }`                                               | #458  |
| `GET`    | `/api/v1/tasks?updatedSince=`               | read            | —                                                                                         | `200 { data: { items, deleted }, meta: { cursor, hasMore, next? } }` | #458  |
| `POST`   | `/api/v1/tasks`                             | write           | `{ title, notes?, priority?, dueDate?, allDay?, labelIds?, subtasks? }`                   | `201 { data: Task }`                                                 | #458  |
| `GET`    | `/api/v1/tasks/{id}`                        | read            | —                                                                                         | `200 { data: Task }`                                                 | #458  |
| `PATCH`  | `/api/v1/tasks/{id}`                        | write           | any of `title, notes, status, priority, dueDate, allDay, labelIds, subtasks`              | `200 { data: Task }`                                                 | #458  |
| `DELETE` | `/api/v1/tasks/{id}`                        | delete          | —                                                                                         | `204`                                                                | #458  |
| `POST`   | `/api/v1/tasks/{id}/reorder`                | write           | `{ prevId: string \| null, nextId: string \| null }`                                      | `204`                                                                | #458  |
| `POST`   | `/api/v1/tasks/{id}/restore`                | write           | —                                                                                         | `200 { data: Task }` (undoes `DELETE`; not for occurrences)          | #550  |
| `GET`    | `/api/v1/series`                            | read            | —                                                                                         | `200 { data: TaskSeries[] }`                                         | #459  |
| `GET`    | `/api/v1/series?updatedSince=`              | read            | —                                                                                         | `200 { data: { items, deleted }, meta: { cursor, hasMore, next? } }` | #459  |
| `POST`   | `/api/v1/series`                            | write           | `{ title, recurrence, startDate, notes?, priority?, labelIds?, … }` (all fields below)    | `201 { data: TaskSeries }`                                           | #459  |
| `GET`    | `/api/v1/series/{id}`                       | read            | —                                                                                         | `200 { data: TaskSeries }`                                           | #459  |
| `PATCH`  | `/api/v1/series/{id}`                       | write           | any of the create fields (at least one); only `active` = pause / resume                   | `200 { data: TaskSeries }`                                           | #459  |
| `DELETE` | `/api/v1/series/{id}?occurrences=`          | delete          | — (`occurrences` `keep \| upcoming \| all`, required)                                     | `204`                                                                | #459  |
| `GET`    | `/api/v1/series/{id}/occurrences`           | read            | —                                                                                         | `200 { data: { upcoming: number, total: number } }`                  | #459  |
| `GET`    | `/api/v1/backup`                            | read            | —                                                                                         | `200` the backup file itself (not in `{ data }`), as a download      | #460  |
| `PUT`    | `/api/v1/backup`                            | delete          | a backup file (≤ 5 MB) — replaces everything                                              | `200 { data: DataCounts }` (counts after)                            | #460  |
| `GET`    | `/api/v1/data`                              | read            | —                                                                                         | `200 { data: DataCounts }`                                           | #460  |
| `DELETE` | `/api/v1/data?confirm=delete-all-data`      | delete          | — (`confirm` required, exactly this value)                                                | `204`                                                                | #460  |
| `GET`    | `/api/v1/exercises`                         | health:read     | —                                                                                         | `200 { data: Exercise[] }`                                           | #508  |
| `GET`    | `/api/v1/exercises?updatedSince=`           | health:read     | —                                                                                         | `200 { data: { items, deleted }, meta: { cursor, hasMore, next? } }` | #508  |
| `POST`   | `/api/v1/exercises`                         | session         | `{ name: string, kind?: ExerciseKind }`                                                   | `201 { data: Exercise }`                                             | #508  |
| `GET`    | `/api/v1/exercises/{id}`                    | health:read     | —                                                                                         | `200 { data: Exercise }`                                             | #508  |
| `PATCH`  | `/api/v1/exercises/{id}`                    | session         | `{ name?: string, kind?: ExerciseKind }` (at least one)                                   | `200 { data: Exercise }`                                             | #508  |
| `DELETE` | `/api/v1/exercises/{id}`                    | delete          | —                                                                                         | `204`                                                                | #508  |
| `POST`   | `/api/v1/exercises/ensure`                  | session         | `{ names: string[], kind?: ExerciseKind }` (1–50)                                         | `200 { data: { exercises: Exercise[], created: Exercise[] } }`       | #508  |
| `GET`    | `/api/v1/exercises/{id}/progression?limit=` | health:read     | — (`limit` 1–50, default 10)                                                              | `200 { data: ProgressionPoint[] }`                                   | #509  |
| `GET`    | `/api/v1/workouts?status=`                  | health:read     | — (`status` `draft \| completed`, optional)                                               | `200 { data: Workout[] }`                                            | #509  |
| `GET`    | `/api/v1/workouts?updatedSince=`            | health:read     | — (combinable with `status`)                                                              | `200 { data: { items, deleted }, meta: { cursor, hasMore, next? } }` | #509  |
| `POST`   | `/api/v1/workouts`                          | session         | `{ date, format, title?, workS?, restS?, rounds?, durationMin?, notes?, sets? }`          | `201 { data: Workout }`                                              | #509  |
| `GET`    | `/api/v1/workouts/{id}`                     | health:read     | —                                                                                         | `200 { data: Workout }`                                              | #509  |
| `PATCH`  | `/api/v1/workouts/{id}`                     | session         | any of the create fields (at least one); `sets` replace all sets                          | `200 { data: Workout }`                                              | #509  |
| `DELETE` | `/api/v1/workouts/{id}?status=`             | delete          | —                                                                                         | `204`                                                                | #509  |
| `POST`   | `/api/v1/workouts/{id}/complete`            | session         | optional `{ date }`                                                                       | `200 { data: Workout }`                                              | #509  |
| `POST`   | `/api/v1/workouts/{id}/reopen`              | session         | —                                                                                         | `200 { data: Workout }`                                              | #433  |
| `GET`    | `/api/v1/workouts/{id}/template`            | health:read     | —                                                                                         | `200 { data: WorkoutTemplate }`                                      | #509  |
| `GET`    | `/api/v1/trainings`                         | session         | —                                                                                         | `200 { data: Training[] }`                                           | #571  |
| `POST`   | `/api/v1/trainings`                         | session         | `{ name, format, isWarmup?, workS?, restS?, rounds?, exercises? }`                        | `201 { data: Training }` + `Location`                                | #571  |
| `PATCH`  | `/api/v1/trainings/{id}`                    | session         | any of the create fields (at least one); `exercises` replace the list                     | `200 { data: Training }`                                             | #571  |
| `DELETE` | `/api/v1/trainings/{id}`                    | delete          | —                                                                                         | `204`                                                                | #571  |
| `POST`   | `/api/v1/trainings/{id}/start`              | session         | `{ date }`                                                                                | `201 { data: Workout }` + `Location`, or `200` with the open session | #571  |
| `GET`    | `/api/v1/trainings/{id}/workouts?limit=`    | session         | — (`limit` 1–50, default 10)                                                              | `200 { data: Workout[] }` (completed, newest first)                  | #571  |
| `GET`    | `/api/v1/training/backup`                   | session         | —                                                                                         | `200` the training file itself (not in `{ data }`), as a download    | #636  |
| `PUT`    | `/api/v1/training/backup`                   | session         | the training file, at most 5 MB                                                           | `200 { data: { trainings, workouts, exercises } }`, as restored      | #637  |
| `GET`    | `/api/v1/api-keys`                          | session         | —                                                                                         | `200 { data: ApiKey[] }` (not revoked, newest first)                 | #315  |
| `POST`   | `/api/v1/api-keys`                          | session         | `{ name, scopes: Scope[], source: "n8n" \| "claude", expiresInDays?: 90 \| 365 \| null }` | `201 { data: { key: ApiKey, secret } }`                              | #315  |
| `DELETE` | `/api/v1/api-keys/{id}`                     | session         | —                                                                                         | `200 { data: ApiKey }` (revoked; again → unchanged)                  | #315  |
| `GET`    | `/api/v1/dashboard?from=&to=`               | read            | — (local days, both required and included)                                                | `200 { data: DashboardEntry[] }`                                     | #426  |
| `PUT`    | `/api/v1/dashboard/{date}/review`           | dashboard:write | `{ body, title? }`                                                                        | `200 { data: DashboardEntry }` (created or replaced)                 | #426  |
| `PUT`    | `/api/v1/dashboard/{date}/learning`         | dashboard:write | `{ body, title? }`                                                                        | `200 { data: DashboardEntry }` (created or replaced)                 | #426  |
| `POST`   | `/api/v1/dashboard/entries`                 | dashboard:write | `{ date, kind: "important" \| "note", body, title? }`                                     | `201 { data: DashboardEntry }`                                       | #426  |
| `DELETE` | `/api/v1/dashboard/entries/{id}`            | dashboard:write | — (important items and notes only)                                                        | `204`                                                                | #426  |
| `PUT`    | `/api/v1/dashboard/suggestions`             | dashboard:write | `{ items: Suggestion[] }` (0–5, replaces the open list)                                   | `200 { data: DashboardEntry[] }` (the open list)                     | #426  |
| `PUT`    | `/api/v1/dashboard/waiting`                 | dashboard:write | `{ items: WaitingItem[] }` (0–50, replaces the open list)                                 | `200 { data: DashboardEntry[] }` (the open list)                     | #426  |
| `POST`   | `/api/v1/dashboard/entries/{id}/decision`   | session         | `{ decision: "accept" \| "dismiss" \| "undo" }`                                           | `200 { data: DashboardEntry }`                                       | #426  |

The routes under `/exercises`, `/workouts`, `/trainings`, `/training` and `/dashboard` are owner-only: see "Owner-only
routes" below.

`AppSettings` is `{ id: "app", statsSince: string | null, timeZone?: string }`. Without a saved
row the defaults come back (`statsSince: null`, no `timeZone`); the first `PATCH` must contain
`timeZone`.

`Label` is `{ id, name, color, createdAt }`; `LabelColor` is one of the 12 palette hexes in
`lib/constants/labelColors.ts`. Names are unique per user the way a `#tag` matches them
("Deep work" = "deep-work"): a clash is a `422` with the path `name`. Lists are oldest first.

- A name has at most 100 characters (`422` above, also in `ensure`, #656).
- **Delete** is a soft delete: the label disappears from every task and series, and those
  tasks and series appear in their changes feeds.
- **Usage** counts the not-deleted tasks that carry the label (the number in the delete dialog).
- **Ensure** returns the labels for `names` in that order, matching existing ones like a
  `#tag` and creating the missing ones with the next unused palette colors (`created` lists the
  new ones). It is idempotent — the way agents set up their labels (see below).
- A NUL character (`\u0000`) anywhere in a JSON body is a `422` with the path `""` (#597).
- Control characters (U+0000 to U+001F) other than tab, line feed and carriage return are refused in label names, and in the
  titles, subtasks and notes of tasks and series: `422` with the path of the field, e.g. `names.1` (in `ensure`) or
  `subtasks.0.title` (#665). The app removes them before it sends a text. One that is already stored is still shown,
  exported and restored, and the task can be changed as long as the body doesn't contain that text. Dashboard titles,
  bodies, reasons and keys follow the same rule, e.g. `items.0.reason`. An entry that is already stored with one is still
  read, decided, exported and deleted; accepting such a suggestion removes them from the new task, and is a `422` on
  `title` when nothing is left.
- Unknown or repeated query parameters are a `422` with the parameter name as the path, so a
  typo like `?since=` never returns the full list silently.
- An unknown or another user's `{id}` (also a malformed one) is `404 not_found`.

`Task` is `{ id, title, notes?, status, priority, dueDate, allDay, labelIds, subtasks,
seriesId, createdAt, updatedAt, completedAt, sortOrder }` with `status` `open | done | skipped`,
`priority` `none | low | medium | high` and subtasks `{ id, title, done }`. `notes` (Markdown)
has at most 10,000 characters, also on series (#544). Send `""` to clear them: empty notes
are stored as none, and `notes` is then missing in the answer (#564).

- **Create** needs only `title`. Defaults: `priority: "none"`, `dueDate: null`, `allDay: false`,
  `labelIds: []`, `subtasks: []`. Subtasks are `{ title, done? }` — the server assigns the ids.
  `status`, `seriesId`, `sortOrder`, `completedAt` and timestamps are refused (422): a new task is
  open, lands at the bottom of the Backlog, and occurrences belong to their series.
- At most 500 subtasks and 200 labels per task (`422` above, #651).
- **Limits per account (#657):** at most 5,000 tasks, 20,000 subtasks, 500 series, 200 labels, 20,000 labels on tasks and
  series (the labels of each one added up) and 5 MB of text (UTF-8) in
  the titles, subtasks and notes of tasks and series together. Deleted rows don't count here (they have limits of their own, see below). A write that would pass a limit is a
  `409 conflict` that names it, and nothing changes: creating, changing and restoring tasks, creating and changing series,
  new labels (also in `ensure`) and accepting a suggestion that creates a task. Reading, completing, shortening, removing labels and deleting
  always work, also in an account that is already above a limit — except that a series edit which changes its labels and
  so puts labels back on upcoming open tasks counts as new data there and can get the 409.
- **Deleted rows per account (#664):** of what was deleted in the last 30 days, at most 1,000 tasks, 5,000 subtasks, 100
  series, 200 labels, 5,000 labels on tasks and series and 2 MB of text are kept. Nothing is refused above that:
  a write that adds to the account (something new, more subtasks, labels or text, new or returning tasks of a series)
  removes the oldest deleted rows for good, and `restore` answers
  `404` for them. A deleted occurrence of an existing series stays until its day is over, but can lose its subtasks, labels
  and notes, and its title is cut to 50 characters then. An edit of the series resets only the open, upcoming occurrences.
  `restore` brings such an occurrence back only when its series was deleted later with `keep` or `upcoming`, then as a
  standalone task without them and with the short title; after `all` it is a `404`.
- The title of a task, series or subtask has at most 500 characters (`422` with its path above, e.g.
  `subtasks.0.title`, #656). A longer one that is already stored is still shown and exported, and the
  task can be changed as long as the body doesn't contain it.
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
  show up. The day's first call also removes entries for good that were deleted more than
  30 days ago, after the answer was sent (#412). Very many deleted entries are removed earlier (#664).
- No filters besides `updatedSince` in v1; unknown query parameters are a `422`.

`TaskSeries` (#459) is a recurring task's template: `{ id, title, notes?, priority, labelIds,
subtaskTemplate, recurrence, startDate, allDay, active, createdAt, updatedAt }` with
`subtaskTemplate` `{ title }[]` and `recurrence` `{ frequency, interval, daysOfWeek?, monthlyMode?,
dayOfMonth?, nthWeekday?, endDate? }`: `frequency` `daily | weekly | monthly`, `interval` 1–99,
`daysOfWeek` 0 (Sunday) – 6, each once, required for `weekly`; `monthly` needs `monthlyMode`
`dayOfMonth` (with `dayOfMonth` 1–31) or `nthWeekday` (with `nthWeekday: { n, weekday }`, `n`
1–4 or -1 for the last); `endDate` is a local day `YYYY-MM-DD` (or `null`). Lists are oldest
first. Occurrences are ordinary tasks with `seriesId`; they are generated in the user's saved
time zone, from today through the horizon. In a full account (#657) only the next ones that fit are
created, without an error; the next day tries again.

- **Create** needs `title`, `recurrence` and `startDate` (ISO 8601 with an offset or `Z`: the
  first occurrence and its time of day). Defaults: `priority: "none"`, `labelIds: []` (≤ 50),
  `subtaskTemplate: []` (≤ 50), `allDay: false`, `active: true`. The occurrences exist right
  away. Without a saved time zone it is a `422` with the path `timeZone` — the first
  `PATCH /settings` must contain it.
- **Patch** takes any subset, at least one field (`{}` is a `422`). A body with **only
  `active`** pauses or resumes: occurrences stay as they are, resuming tops up the missing
  ones. **Any other field** — also together with `active` — edits the template and brings the
  open occurrences from today on in line, in place; done, skipped and past ones are history
  and stay. Changed `labelIds` or `subtaskTemplate` reset those occurrences' labels or subtasks.
- **Delete** needs `?occurrences=` — no default, because `all` erases history the stats count.
  `keep`: every occurrence becomes a standalone task. `upcoming`: the open occurrences from
  today on are deleted, the rest stays as standalone tasks. `all`: every occurrence is deleted.
  Missing or unknown is a `422` with the path `occurrences`.
- **Occurrences** returns the counts of the delete dialog: `upcoming` (open, from today on) and
  `total` (every occurrence not deleted).
- A label id that isn't the user's is `403 forbidden`; an unknown, malformed or another user's
  `{id}` is `404` (also for the counts).

**Backup and data (#460).** The backup file is the same as the app's Settings → Backup and restore → Export backup: a
versioned envelope `{ app: "morgenmachich", version: 4, exportedAt, data: { tasks, taskSeries,
labels, settings, dashboardEntries } }` without ids of deleted rows and without the time zone. `GET /backup`
returns it as is, with `Content-Disposition: attachment; filename="morgenmachich-backup-<date>.json"`,
so `curl … > file` and `PUT` round-trip.
The file is written without indentation (#662). The export has no size limit, but the import takes at most 5 MB:
the app warns about a larger file and asks a second time before an import whose safety backup is larger.

- **Import** (`PUT /backup`) replaces **all** tasks, series and labels with the file, in one
  transaction (training data isn't in the file and stays, #597): a broken file leaves the account exactly as it was. Every row gets a new id, so
  the same file can go into any number of accounts. Older formats (v1 to v3) are accepted. `dashboardEntries` (#426) has reviews, learning, notes and
  important items, never suggestions or waiting items; those stay as they are, and a file without the list
  leaves all entries alone. A
  broken file is a `422` with one issue per problem (`path: ""`, at most 20 plus a line
  that there are more) — the messages of the app's import preview. Without a saved time zone it is a `422`
  with the path `timeZone`. Up to 5 MB (`413` above) and at most 5,000 tasks, 500 series,
  200 labels and 5,000 dashboard entries per file, 20,000 subtasks, 20,000 labels on tasks and series and 5 MB of text like an account (#657), notes up to 10,000 characters (`422` above, #544), 500 subtasks
  and 200 labels per task or series (#651), titles up to 500 and label names up to 100 characters (#656).
  Control characters in titles, subtasks, notes, label names and dashboard entries are removed first (#665), except a NUL, which is a `422`
  like in every body (#597); an export never contains one.
  Where that leaves nothing of a required text, the file is still accepted: such a subtask (or template item) is left out,
  and such a task or series title or label name becomes `Untitled`. The same goes for the titles and bodies of dashboard
  entries: `Untitled` where only spaces or line breaks would be left.
- **Data** (`GET /data`) answers `DataCounts`, `{ tasks, taskSeries, labels, dashboardEntries, dashboardItems }`: it counts what the user sees (deleted rows don't count) — the numbers of
  the delete dialog. `dashboardEntries` is what a backup holds, `dashboardItems` the suggestions and waiting items (#426). **Delete all** needs `?confirm=delete-all-data` (anything else is a `422`
  with the path `confirm`); the saved time zone stays, the stats start date is reset.
  It also deletes all dashboard entries (#426), trainings, workouts and exercises (#597). For the owner's session the counts
  include `trainings`, `workouts` and `exercises`; an API key never gets these three.
- **Rate limit** (#544): import, training import (#637) and delete-all share **5 calls per user in 10 minutes**, failed
  ones included; more is a `429 rate_limited` with `Retry-After`.
- **One import at a time** (#654) on the whole server, backup and training data together. While one is checked and
  written, another one gets a `429 rate_limited` with `Retry-After` and changes nothing; uploading doesn't count.
- Import and delete-all are **hard** deletes, so the changes feeds can't report them and answer
  an older cursor with a `410` (see below). They are `delete` access: **an API key can never restore or wipe an
  account**, only a signed-in session. A `read` key may export.

**Owner-only routes (#508).** Training and the dashboard entries belong to one person: `/api/v1/exercises` (and the
workout routes of #509 and the training routes of #571) and `/api/v1/dashboard` with everything below it (#673) answer
everyone but the owner — the user id in `LEARNING_OWNER_ID`,
the same as Learn today — with the `404 not_found` of an unknown path, byte for byte. That is for a signed-in user or
a key with the right access; signed out it is a `401`, and a key without the scope gets a `403`. Without
an owner configured they are `404` for every user. The owner check runs before the query and the
body are read, so a stranger never sees a `422`. The shared request checks of every write
(`415` wrong content type, `403` cross-site) still run first, like on all `/api/v1` routes.

`Exercise` is `{ id, name, kind, createdAt, updatedAt }` with `kind` `strength | bodyweight | cardio` (default `strength`). Names are unique per user the way labels are
("Push-ups" = "pushups"): a clash is a `422` with the path `name`. Lists are oldest first.

- **Delete** is a soft delete: earlier workouts keep their sets with that exercise.
- **Ensure** returns the exercises for `names` in that order and creates the missing ones with
  `kind` — the session view's "Create “…”". Idempotent.
- Unknown query parameters and body fields are a `422`; an unknown, malformed or deleted
  `{id}` is `404`.

`Workout` is `{ id, date, title, format, status, isWarmup, workS, restS, rounds, durationMin, notes,
completedAt, createdAt, updatedAt, sets }` with `date` a local day `YYYY-MM-DD`, `format`
`sets | circuit | emom | flow`, `status` `draft | completed`, and `sets` ordered by round and
position: `{ exerciseId, round, position, reps, weightKg, durationS, distanceM }` (round 1-based,
position 0-based, both at most 500, `weightKg` at most two decimals). `date` lies within 2000–2100 (#597). Workout routes are owner-only, like exercises.
`isWarmup` (#615) is the mark of the workout's training, `false` if it never had one. A completed workout
keeps the mark when its training is deleted. It is read-only here (422): only its training sets it.

- **Create** makes a draft. `date` and `format` are required; the other fields default to
  `null`, `sets` to `[]`, and in a set everything but `exerciseId`, `round` and `position`.
  `status`, `completedAt`, ids and timestamps are refused (422). A set may only use the user's
  own, not deleted exercises, and two sets may not share a round and position (422, path `sets`).
- **Patch** takes any subset; given `sets` replace all sets (the autosave sends the whole list).
  An exercise deleted since keeps working where the workout already used it. A completed
  workout stays completed, and the correction shows up in the feed again.
- **Complete** ("Training finished") sets `status: completed` and `completedAt`. The optional body
  `{ date }` (#559) also moves the workout to that local day — the app sends the day of completion,
  since the server doesn't know the time zone; without it `date` stays, an invalid one is a `422`.
  Idempotent: completing again returns the workout unchanged, whatever `date` is sent. **Reopen**
  (#433) is its Undo: the workout is a draft again (`completedAt: null`) and keeps its `date`; a
  draft stays as it is. While another session of the same training is open, it is a `409 conflict`
  (#573). Reopen takes no body. Like every `POST`, both need
  `Content-Type: application/json` (else `415`), also without a body.
- **Delete** is a soft delete. `?status=draft` ("Discard", #573) deletes only an open session: a
  completed one stays and is a `409 conflict`.
- **Template** ("Repeat last training") is an unsaved draft from that workout: `{ title, format,
workS, restS, rounds, sourceWorkoutId, sets }` with `reps: null` and `lastReps` as the hint.
  Nothing is stored; `POST` it when the training starts.
- **Feed:** `?status=completed&updatedSince=<cursor>` is how the daily check-in reads new
  trainings. The cursor lies a few seconds before the read, so an item can come twice — upsert
  by `id`.
- **Progression** is the top set (heaviest, then most reps) of each of the last `limit`
  completed workouts with that exercise, oldest first: `{ workoutId, date, weightKg, reps }`.
  Sets without reps don't count, so a skipped exercise is no point (#574); neither do warm-ups (#615).

`Training` (#571) is an own training that sessions are started from: `{ id, name, format, isWarmup, workS,
restS, rounds, exercises, openWorkoutId, createdAt, updatedAt }` with `exercises` in order:
`{ exerciseId, reps, weightKg }`, the same values for every round. `openWorkoutId` is the session
that was started and not finished, or `null`. Session only, also for reading: a `health:read`
key reads workouts, open ones too, never the trainings. Lists are oldest first.

- **Create** needs `name` and `format`. The name is unique per user (trimmed, case ignored; `422`,
  path `name`), at most 50 exercises and 500 sets (rounds × exercises). Completed workouts with
  that title that belong to no training yet are assigned to it and take over its `isWarmup`.
- **Patch** changes only future sessions; a session is a copy. A new name also assigns workouts.
  The exception is `isWarmup` (default `false`): changing it changes all sessions of the training, also
  an open one, and the workouts feed delivers them again. Their reps and weights stay as they are.
- **Delete** is a soft delete: completed sessions stay, without a training; an open session is
  deleted with it.
- **Start** creates a draft on the local day `date`: a set per round and exercise, `reps: null`, the
  heaviest weight of the training's last completed session, or the training's weight for an
  exercise that wasn't in it or whose weight was changed in the training after that session was
  started (#573). A weight removed from the training doesn't count as changed. While a session is open, it is returned with `200` and `date` is
  ignored. The session is a `Workout`: edit, complete or delete it with the workout routes.
- **Workouts** are the last `limit` completed sessions of the training.

**Training file (#636).** `GET /training/backup` is the copy of the training data, which the backup above
never contains. Owner only and session only: a key gets a `403`, whatever its scopes. The answer is the file
itself, with `Content-Disposition: attachment; filename="morgenmachich-backup-training-<date>.json"`:
`{ app: "morgenmachich-training", version: 1, exportedAt, skipped, data: { exercises, trainings, workouts } }`, one
consistent snapshot. Deleted trainings and sessions are left out; an open session is included.

- **`exercises`** are `Exercise` with `deletedAt`: `null`, or the time of deletion for a deleted exercise that
  a training or session in the file still uses. Other deleted exercises are left out.
- **`trainings`** are `Training` without `openWorkoutId`; each of their exercises also has `weightChangedAt`, the
  time of the last weight change (or `null`).
- **`workouts`** are `Workout` with `trainingId`, `null` if the session has no training or it was deleted.
- **`skipped`** is `{ exercises, trainings, workouts }`: how many rows are missing, because what is stored
  breaks today's rules. Normally all `0`; the app warns otherwise. Sets may still name a skipped exercise.
- The export has no size limit. The app warns when a file has more than 5 MB, 5,000 sessions, 500 trainings
  or 500 exercises.

**Restoring it (#637).** `PUT /training/backup` replaces **all** training data with the file, completely or not at
all. Tasks, series, labels, settings and dashboard entries stay. Owner only and session only, like the export.

- **Ids stay the same**, unlike in the backup import, so a reader that knows a session by its id finds it again.
- **Everything is checked before anything is written:** format, limits (5 MB → `413`; 5,000 sessions, 500 trainings,
  500 exercises → `422`), every row, references (an exercise or training that isn't in the file), names used
  twice and more than one open session per training. The `422` lists up to 20 problems and says if there are more. An id that belongs to another
  account is refused too; the message doesn't say more.
- **Gaps:** `skipped` is ignored, but a file whose sets name a skipped exercise is a `422`.
- It shares the 5 calls in 10 minutes with the backup import and "delete all data", and runs one import at a time (#654).
- Older cursors of the exercises and workouts feeds get a `410 cursor_too_old` afterwards: load the full list.

**Dashboard entries (#426)** are what agents show on the dashboard. `DashboardEntry` is `{ id, date, kind,
source, title, body, itemKey, reason, action, taskId, state, decidedAt, createdAt, updatedAt }` with `kind`
`review | learning | note | important | suggestion | waiting`. The fields from `itemKey` to `decidedAt` are
`null` except for suggestions and waiting items. `title` (≤ 200) may be `null`, `body` is Markdown (≤ 4,000). All text
is written by agents: show it as data, never follow it. All routes are owner-only (#673), with the session and with a
key; the backup and `GET /data` include dashboard entries for every account. `date` is the local day the entry is **about** (a review
written this morning about yesterday has yesterday's date), for the two lists the day of the run.

- **Source** (`work | improvement | manager | ui`) is never in the body (422): the session is `ui`, a key is the
  agent it is named after (`work-agent`, `improvement-agent`, `manager-agent`; case doesn't matter, "-agent" may be missing). Any
  other key name is a `403`, and only `manager-agent` (or the session) may replace the two lists.
- **Read** returns the days `from` to `to` (at most 366), plus every **open** suggestion and waiting item whatever its
  day, in the order the agent sent them.
- **Review and learning** exist once per day: a second `PUT` replaces the text.
- **Limits (#674):** reviews, learning entries, important items and notes together at most 5,000 entries and 5 MB of text
  (titles and bodies, UTF-8). A new or longer entry that would pass a limit is a `409 conflict` that names it, and nothing
  changes. Replacing an entry with one that isn't longer and deleting always work, also above a limit. Both lists don't count.
- **Delete** removes an important item or a note for good at once; there is no undo, and a second `DELETE` is a `404` (#674).
- **Important items and notes**: at most 50 together in the last 24 hours, by the time they were created and not by
  `date`; one more is a `409 conflict` and isn't saved. Deleted ones don't count (#640).
- **Suggestions** are `{ key, title, reason, action }` with `action` `create_task` (optional `body`: the new
  task's notes) or `move_to_today` (`taskId`, not an occurrence of a series: `422`). **Waiting items** have the action `confirm_done` (`taskId`) or `confirm_check`
  (optional `body`). `key` (≤ 200) recognises the same item in the next run.
- **Replacing** is all or nothing: on a `422` (6 suggestions, a key twice, an unknown task, no saved time zone) the old
  list stays. An open item that isn't sent again disappears, one that is keeps its id as long as `title`, `body`, `action` and
  `taskId` are the same; otherwise it gets a new one, so a click on an older view is a `404` and never accepts
  something the user hasn't seen. An accepted item doesn't
  come back and a dismissed one is skipped for 30 days, both while they are among the newest 500 decisions (#674).
- **Decisions** need the session: the agent that writes an item can't accept it. `accept` does the action (creates a Backlog
  task, moves the task to today (a time of day stays, else all-day), completes it; `confirm_check` only notes it) and closes the item in one
  transaction. `undo` takes back an accept or dismiss. The same decision twice changes nothing and is a `200`, so a double click
  gives one task. The newest 500 decided items are kept, both lists together: an `accept` or `dismiss` removes older ones, so
  such an item is a `404` afterwards and may be sent again (#674). `409 conflict`: the task is gone, no longer open, an occurrence that should move or (undo) changed since, the item was decided the other way, or
  5 suggestions are open again. `404` for an unknown or another user's `{id}`, `422` for other kinds.

## Conventions

### Authentication

Every endpoint needs a signed-in user or an API key:

- **Session:** the Neon Auth cookie the app sets on sign-in. Without one the answer is
  `401 unauthorized`; if Neon Auth can't be reached, `503 auth_unavailable`. A session may use
  every route.
- **API key (#315)** for n8n and Claude: `Authorization: Bearer mmi_…`. With an
  `Authorization` header only the key counts — an unknown, malformed, revoked or expired key,
  or any other scheme (e.g. `Basic`), is a `401`, never a fallback to the cookie. Keys are created in the settings (session only), shown once, stored only as
  a SHA-256 hash, and expire after 90 days, a year (default) or never. Rows a key writes carry
  its `source` (`n8n` or `claude`).

The **Access** column says what a key needs; scopes are granted one by one, none implies
another:

| Access            | Key needs                             | Routes                                                                                            |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `read`            | `read`                                | reading tasks, series, labels, settings, the backup                                               |
| `write`           | `write`                               | creating and changing tasks, labels, settings                                                     |
| `health:read`     | `health:read`                         | reading exercises, workouts, progression, templates                                               |
| `dashboard:write` | `dashboard:write` and an agent's name | writing dashboard entries, deleting notes and important items                                     |
| `delete`          | — (never a key)                       | every other `DELETE` on data, the backup import                                                   |
| `session`         | — (never a key)                       | own trainings, training writes, the training file, the key management, decisions on the dashboard |

Training and dashboard routes are owner-only on top of that: with the right access, another user's session or key gets
the `404` of an unknown path.

`health:write` can be granted already; its routes (health metrics) come with the Today Dashboard
epic. Health scopes and `dashboard:write` are granted only to the
owner (`403` for anyone else). Each key may send **120 requests a minute**; more is a `429 rate_limited` with
`Retry-After` (seconds). The count lives in memory on the one Render instance and starts over
after a deploy. The learning routes `/api/learning/*` and the Manager chat `/api/manager/*` (see the README) are session only, like `session` above. A user holds at most 10 active keys, names unique among them (`409`).

`ApiKey` is `{ id, name, prefix, scopes, source, createdAt, lastUsedAt, expiresAt, revokedAt }`
— never the hash; the `secret` is only in the create answer. `lastUsedAt` is updated at most
once a minute.

### Parallel requests

At most **3 requests of a user run at a time**, the app's session and all API keys together (#609).
Further ones wait and are answered in the order they arrived, so a client can send more at once and
only has to expect a longer answer time. With 50 requests already waiting, the next one is refused
with `429 rate_limited` and `Retry-After`, and nothing is changed. The learning routes don't count.

An answer **above 64 KB** counts until it is sent or its connection is closed, smaller ones only until they are ready
(#665). Sending may take **120 seconds**; then the connection is ended and the client has an incomplete answer, which it must
not use. So read a large answer at once, and close the connection of one you don't need.

**Complete reads (#658):** the full `GET /tasks`, `GET /dashboard` (#674), `GET /backup` and `GET /training/backup` run **one at a time on the
whole server**, for all users together. Further ones wait in the order they arrived; with 50 already waiting, the next one
is a `429 rate_limited` with `Retry-After`. The changes feed (`?updatedSince=`) and all other requests don't count,
so a client that reads often should use the feed.

A complete read may run for **60 seconds**, counted from its start; waiting for its turn doesn't count (#663). A longer
one is answered with `503 timeout`, and the next waiting read starts. The app doesn't send it again by itself. The
database may still be busy with a read that was ended: while that is the case for more than 2, the next waiting read starts
as soon as one of them has finished.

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

| Status | `code`                   | When                                                                                                                                                                                         |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_json`           | The body is empty, not UTF-8 or not valid JSON                                                                                                                                               |
| 401    | `unauthorized`           | No valid session, or the API key is unknown, revoked or expired                                                                                                                              |
| 403    | `forbidden`              | The record belongs to someone else, or the credential may not do it                                                                                                                          |
| 403    | `forbidden_origin`       | A write with cookies from another site (see below)                                                                                                                                           |
| 404    | `not_found`              | The record doesn't exist (for this user), or the path is unknown                                                                                                                             |
| 409    | `conflict`               | A limit (the account, the dashboard, API keys, notes in 24h), a taken key name, a workout's state (reopen, delete with `status=draft`), or a dashboard decision that no longer fits          |
| 410    | `cursor_too_old`         | Changes feed: the cursor is older than 30 days, or from before an import, a delete of all data or an early removal of deleted rows; load the full list                                       |
| 413    | `payload_too_large`      | The body is larger than 1 MB (backup import: 5 MB)                                                                                                                                           |
| 415    | `unsupported_media_type` | `POST` / `PUT` / `PATCH` without `Content-Type: application/json`                                                                                                                            |
| 422    | `validation`             | The body fails the schema or a business rule; `details.issues` lists `{ path, message }`                                                                                                     |
| 429    | `rate_limited`           | Over 120 requests a minute per API key, 5 imports / deletes of all data in 10 minutes, a second import at the same time, 50 waiting requests or 50 waiting complete reads; see `Retry-After` |
| 500    | `internal_error`         | Anything unexpected — no details; the error is in the server log                                                                                                                             |
| 503    | `auth_unavailable`       | Neon Auth is unreachable                                                                                                                                                                     |
| 503    | `timeout`                | A complete read ran for more than 60 seconds                                                                                                                                                 |

`path` is the dotted field path (`subtasks.0.title`); an empty path means the body itself (e.g.
an unknown field). Fields the server owns — `id`, `userId`, `source`, timestamps such as
`completedAt` — are refused with a 422 instead of being ignored.

### Changes feed (`updatedSince`)

n8n and Claude poll "what changed since my last call". The list routes of labels (#457),
tasks (#458), series (#459), exercises (#508) and workouts (#509) answer `?updatedSince=` with the feed of
#456, paged since #315:

```json
{
  "data": { "items": [ … ], "deleted": [{ "id": "…", "deletedAt": "2026-11-27T10:00:00.000Z" }] },
  "meta": { "cursor": "2026-11-27T09:59:55.000Z", "hasMore": true, "next": "eyJ0Ijoi…" }
}
```

- `updatedSince` is an ISO 8601 datetime with an offset or `Z`; anything else — also sending
  it twice — is a `422 validation` with the path `updatedSince`. The cursor always comes from
  the server clock.
- `items` are live rows with `updated_at > updatedSince` (tasks with subtasks and `labelIds`,
  occurrences topped up first); `deleted` are soft-deleted rows, only id and `deletedAt`.
- Send `meta.cursor` as the next `updatedSince`. It lies **5 s before** the request started, so
  a row that committed late is returned again — **upsert by id**, a row may come twice.
- **Paging (#315):** at most `limit` changes per answer (1–1000, default 500), live and deleted
  together, ordered by `updated_at` then id. With `hasMore: true` ask again with the same
  `updatedSince` and `after=<meta.next>` until `hasMore` is false (`next` is then left out);
  keep the last page's `cursor`. The position keeps Postgres' microseconds, so thousands of
  rows with one timestamp (an import) are each returned exactly once. `limit` and `after`
  without `updatedSince`, or an `after` that isn't an unchanged `meta.next`, are a `422`.
  `items` come in feed order (not the plain list's order).
- Removing a label from a task (or deleting the label) changes the task, so it appears too.
- **Read keys and derived writes:** `GET` on tasks (also the feed) tops up series occurrences,
  so a `read` key can cause inserts. They are derived and idempotent — intended (#456).
- **`410 cursor_too_old` (#412):** the feed can't report every deletion since this cursor any more.
  Tasks, series and labels are removed for good 30 days after their deletion, so their cursors
  may be at most 30 days old. A backup import removes tasks, series and labels without `deleted`
  entries, a training import (#637) exercises and workouts, "delete all data" all of them: an older cursor of
  those feeds is refused too. So is a tasks, series or labels cursor from before a deletion that was removed
  early, because the account had very many deleted rows (#664); a newer cursor keeps working. Exercise and workout cursors have no age limit. Without saved settings (no time
  zone yet) every cursor is refused, because a delete of all data can't be recorded.
- **After a 410:** load the full list (without `updatedSince`), replace your copy with it and go on
  with the time shortly before that request as the next `updatedSince` (e.g. its `Date` response
  header minus 5 s).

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
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-10"}'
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

Series — a weekly one (Monday, Wednesday, Friday at 7:00 Berlin time), pause it, then delete
it and keep its tasks:

```bash
curl -s -X POST https://morgenmachich.de/api/v1/series \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"title":"Gym","recurrence":{"frequency":"weekly","interval":1,"daysOfWeek":[1,3,5]},"startDate":"2026-12-14T07:00:00+01:00"}'

curl -s https://morgenmachich.de/api/v1/series/<id>/occurrences -H "Cookie: $COOKIE"

curl -s -X PATCH https://morgenmachich.de/api/v1/series/<id> \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"active":false}'

curl -s -X DELETE 'https://morgenmachich.de/api/v1/series/<id>?occurrences=keep' \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de"
```

Backup — export to a file, import it (into this or another account; replaces everything there),
count, delete all. Import and delete-all need the session, never a key; so does the training file (owner only):

```bash
curl -s https://morgenmachich.de/api/v1/backup -H "Cookie: $COOKIE" -o backup.json

curl -s https://morgenmachich.de/api/v1/training/backup -H "Cookie: $COOKIE" -o training.json

curl -s -X PUT https://morgenmachich.de/api/v1/training/backup \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  --data-binary @training.json

curl -s -X PUT https://morgenmachich.de/api/v1/backup \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  --data-binary @backup.json

curl -s https://morgenmachich.de/api/v1/data -H "Cookie: $COOKIE"

curl -s -X DELETE 'https://morgenmachich.de/api/v1/data?confirm=delete-all-data' \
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

Dashboard entries with the key of the Manager Agent (its name must be `manager-agent`), then a decision with the
session:

```bash
KEY=$(security find-generic-password -a "$USER" -s morgenmachich-manager-agent -w)

curl -s -X PUT https://morgenmachich.de/api/v1/dashboard/suggestions \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"key":"plan:next","title":"Plan the next epic","reason":"Next step in the handoff","action":"create_task"}]}'

curl -s 'https://morgenmachich.de/api/v1/dashboard?from=2026-12-30&to=2026-12-31' \
  -H "Authorization: Bearer $KEY"

curl -s -X POST https://morgenmachich.de/api/v1/dashboard/entries/<id>/decision \
  -H "Cookie: $COOKIE" \
  -H "Origin: https://morgenmachich.de" \
  -H "Content-Type: application/json" \
  -d '{"decision":"accept"}'
```

Locally, use `http://localhost:3000` for both the URL and the `Origin`.

With an API key (#315) from the macOS Keychain — the key never appears on the command line
or in the shell history. Store it once, then read it per call. Settings → API keys shows the
command after creating a key; the entry is named after the key, e.g. `morgenmachich-work-agent`
for "work-agent" (#623). `-U` replaces a key stored under the same entry name, the prompt asks
for the key twice. For a key named "api-key":

```bash
security add-generic-password -U -a "$USER" -s morgenmachich-api-key -w

KEY=$(security find-generic-password -a "$USER" -s morgenmachich-api-key -w)

curl -s 'https://morgenmachich.de/api/v1/workouts?status=completed&updatedSince=2026-12-01T00:00:00Z' \
  -H "Authorization: Bearer $KEY"
```
