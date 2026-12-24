# SentryBox product specification

## 1. Product scope

[SentryBox](product.md) collects application errors and warnings, groups them
into issues and supports web and Android investigation, transition notifications
and human-directed delegation. See
[Sentry compatibility](reference/sentry-compatibility.md) for accepted
Envelope items, response codes, fidelity limits and read routes.

## 2. Architecture and trust boundaries

One [application process](architecture.md) owns SQLite and separate HTTP listeners.

- Public ingest accepts Envelope POSTs, CORS preflights and minimal
  `/health/live`. It exposes no operator data.
- The private operator listener serves the console, API, downloads, metrics
  and readiness. Restrict its network access. The `local` profile trusts
  callers who can reach it. In `google` mode, Workspace sign-in grants
  access to all projects. Browser mutations require same-origin checks
  and a CSRF token. Use separate, scoped machine credentials for services.
- The optional Internet operator listener requires Google mode and the approved
  HTTPS origin. It serves the web console, human API and Android sessions.
  It has its own sign-in rate limits, host cookies and Google redirect.
  It shares accounts, data and grants with the private operator. It excludes
  machine bearers, Sentry compatibility routes, metrics and readiness.
- The optional worker listener serves five compatibility reads scoped to
  one assigned project and separate health probes. An unassigned worker
  has no project access. Operator sessions cannot authorize worker reads.

Google mode checks verified Workspace membership at login. Human permissions
are flat across projects. Provisioning still needs an environment-specific
grant. Native mobile sessions have their own route restrictions. Human
sessions expire after seven days of inactivity or thirty days in total.
Revoke existing sessions explicitly when removing access. The optional
[task email grant](#task-email) has a separate owner and lifetime. The
[authorization guard](../apps/server/src/auth/guard.ts) limits machine clients
by listener, method and route. For installation controls see [network exposure](examples/intexuraos-home-dev/runbooks/network-exposure.md).

## 3. Product data model

Each project has a numeric ID, a slug and an enabled state. An ingest key
binds a project to an environment, allowed browser origins and delivery
configuration. An event identifies one occurrence. Its issue tracks state,
generation and counts across retained occurrences. Releases can vary within
one issue. A missing release remains unknown.

## 4. Ingest contract

Each configured project/environment pair has a standard DSN:

```text
https://<public-key>@<public-ingest-host>/<numeric-project-id>
```

The SDK sends to:

```text
POST /api/<numeric-project-id>/envelope/?sentry_version=7&sentry_key=<public-key>&sentry_client=<sdk>
```

SentryBox accepts an event only when the numeric project ID and public key map
to the same enabled project and the event environment equals the environment
bound to that key. Event tags and payload fields cannot override this routing
authority. Browser requests must match the configured origin allowlist exactly.

The server limits compressed and decompressed sizes and concurrent ingest
requests. It sets HTTP request and connection timeouts and applies global,
source and project rate limits. It measures parsing duration without enforcing
a parsing deadline.

The server checks every event's environment and ID before storing any
occurrence. A single SQLite transaction commits all admitted events, issue
changes, facet counts, webhook outbox entries and mobile alert rows. A failed
write rolls back the transaction and returns `503`.

A retry of a retained `(project_id, event_id)` does not increase the count.
Distinct IDs remain separate occurrences even if grouped together.

### Migration shadow forwarding

Forwarding is disabled by default. To opt in on a separate migration deployment,
set `forwarding.mode` to `shadow` on the intended project and environment ingest
key and set `forwarding.secretRef` to the service secret reference for that
environment's trusted legacy Sentry HTTPS DSN. Provision that DSN in the service
secret store and apply the project configuration. The project and host in the
referenced DSN determine the destination.

After successful local processing of an Envelope with a validated event item,
shadow mode queues the original incoming Envelope bytes, including any items
discarded locally and any personal or sensitive data present in the original.
Local redaction applies only to the normalized representation. The bounded queue
holds its copy in memory and forwards on a best-effort basis. Delivery outcomes
do not change the SDK response.

## 5. Normalization and privacy

Redaction and normalization finish before any event database write. SentryBox
stores only the bounded data needed to diagnose an admitted failure:

- title, formatted message, logger, level, and platform;
- exception type, value, mechanism, and frames;
- at most 100 breadcrumbs;
- release, environment, server name, and at most 100 user tags;
- selected, redacted contexts and extras; and
- request, trace, and task correlation identifiers selected from safe aliases.

The display title uses a nonblank SDK title, then message, exception value, or
exception type. If none is available, it describes the exception or names the
event level.

Recursive redaction treats credential, authorization, cookie, token, password,
secret, API-key, request-body, user-content, and content-preview fields as
sensitive without regard to key case. Diagnostic strings also pass through
secret-pattern redaction. SentryBox omits sensitive tag names and their values
before applying tag limits or resolving truncated-name collisions. Request
context retains a sanitized URL, method, and an allowlist of diagnostic headers.
For request URLs and stack frame `filename` and `abs_path`, SentryBox removes URL
credentials, fragments, and sensitive query fields. It retains ordinary source
paths and diagnostic query fields, masks recognized secrets in remaining query
values and path segments, and drops malformed absolute URLs. SentryBox stores a
bounded projection of the original Envelope and discards request bodies.

| Normalized field      | Limit         |
| --------------------- | ------------- |
| Title                 | 4 KiB         |
| Message               | 4 KiB         |
| Exception frames      | 200           |
| Breadcrumbs           | 100           |
| Tags                  | 100           |
| Tag key/value         | 200 B / 1 KiB |
| Normalized event JSON | 512 KiB       |
| Recursive structure   | 8 levels      |

Truncation is deterministic, recorded with the normalized event, and visible to
consumers. Downloads and exports contain only this redacted stored model. Known
differences from Sentry event fidelity are documented explicitly in the
[compatibility matrix](reference/sentry-compatibility.md#compatibility-matrix).

These rules apply when new events are ingested. Older rows and previously
downloaded exports keep the data captured by the rules in effect at ingest.
Operators can use issue deletion to remove affected retained events and
deliveries, or let normal retention expire the data. Review the separate
inventory of SQLite backups, snapshots, and exports and restrict, expire, or
remove affected copies under the deployment's retention policy. Restoring an old
backup can reintroduce these rows. Review the restored data before granting
operator access or serving downloads.

## 6. Grouping and issue lifecycle

The issue key is:

```text
project_id + fingerprint_version + fingerprint
```

Fingerprint version 2 hashes the 64 lowercase ASCII hex characters of the
v1 digest followed by the exact UTF-8 bytes of the verified environment
with SHA-256. Even an explicit SDK fingerprint is scoped to its environment.
The v1 base digest uses this precedence:

1. A non-default explicit Sentry fingerprint, combined with exception type and
   service.
2. For exceptions: exception type, normalized exception message, service, and
   up to five relevant application frames. This exception strategy applies only
   when the selected exception has a usable string `type` or `value`.
3. Otherwise: logger, service, and a normalized message template. SentryBox
   selects a nonblank string `message`, `message.formatted`, or
   `message.message` before falling back to the SDK title. A
   stacktrace-only or otherwise nonempty exception without a usable string type
   or value falls through to this generic logger, service, and title/message
   strategy.

Frame identity uses module, filename, and function rather than line/column.
Vendor frames are excluded. For an absolute filename, a volatile prefix is
removed only when the path contains a stable `app`, `apps`, `lib`, `packages`, or
`src` anchor; an unanchored absolute root remains part of the fingerprint and two
different roots remain distinct. Query strings, UUIDs, common hash lengths,
timestamps, and standalone numeric identifiers are normalized before hashing.
The explanation and algorithm version are stored. A future change to the hash
or templating algorithm requires a new version. Equivalent structured and plain
messages use the same base digest. Retries of retained event IDs keep their
original issue within the project.

**Before upgrading**, keep a verified SQLite checkpoint and the matching
image. Review each migration the database will cross. Append new migrations
to the [ordered list](../apps/server/src/storage/migrate.ts). Never rewrite a
migration already applied to an installation.

- **Schema 11 permanently deletes issues spanning multiple retained
  environments**, including their events, facets, tags, deliveries and
  redrives. Single-environment issues retain their IDs, lifecycle state
  and delivery history. The migration sends no notifications.
- **Schema 12** records first receipt per project. Projects with retained
  events begin as `received`, other existing projects as `unknown`, and
  new projects as `waiting`. The first stored event establishes `received`
  even if retention later removes it. This migration preserves issue history.
- **Schema 13** adds Android alert delivery for new transitions.
- **Schema 14** adds the shared agent queue. Existing issues stay unassigned.
  Upgrade the server before publishing clients that use the queue.
- **Schema 15** adds [task email delivery records](#task-email) and holds
  pending mail on task changes or project disablement. Migration creates
  no approvals for existing tasks. Older clients remain queue-only.

An older runtime cannot open a newer schema. Repair forward to preserve
writes after the checkpoint. Restoring it discards those writes.

Issue states are `unresolved` and `resolved`:

- The first occurrence creates an unresolved issue at generation 1.
- Repeated occurrences update retained counts and facets without generating a
  new issue transition.
- Resolve records the resolved state and time without deleting evidence.
- The first later occurrence atomically reopens a resolved issue and increments
  generation.
- Manual reopen preserves the generation and emits no new error notification.
- Permanent delete removes the issue, occurrences, facets, and associated
  pending delivery state and agent tasks transactionally. A later matching event creates a new
  issue.

SentryBox does not infer resolution from pull requests or automation state.

## 7. Automation delivery

A webhook destination is configured per project/environment ingest key and is
either `disabled` or `live`. Creation of a new issue and regression of a
resolved issue each create at most one immutable outbox transition in the same
transaction as the issue change. Repeated occurrences do not each create an
alert.

Disabled mode records a non-dispatchable `suppressed` audit row. Enabling a
destination does not release suppressed history; only later issue creations or
regressions can create pending deliveries. This prevents a backlog from being
sent when a destination becomes live.

The dispatcher retries transient failures with bounded backoff for up to seven
days, treats any `2xx` response as success, and dead-letters permanent client
failures. The operator UI/status API exposes failed delivery state and supports
explicit redrive after correction. Retries reuse the exact persisted body and
signature. The only Sentry-shaped payload contract is defined in
[Sentry compatibility](reference/sentry-compatibility.md).

Android push uses a [separate queue](../apps/server/src/push/queue.ts).
Creation and regression each record one alert per issue generation,
independent of webhook configuration. Delivery requires a configured sender
and opted-in devices. Provider acceptance alone cannot establish that the
phone received or displayed the alert. Neither notification path creates
an [agent task](#agent-queue).

## 8. Storage and retention

SQLite uses WAL mode, foreign keys, a busy timeout, WAL auto-checkpoint,
incremental auto-vacuum, and ordered forward migrations. Facet, ordering, and
retention fields use indexed columns or facet rows. Normalized event payload
JSON is gzip-compressed. List queries use stored projections when available.
The compatibility event list decodes older payloads only for historical
rows on the requested page. Text search uses `LIKE` over titles, messages,
exception types and culprits. Use the exact lookup below for an event ID.

Retention uses the server's receipt time (`received_at`). The sweeper removes
events older than 30 days in batches of up to 500. After each batch it
recomputes issue counts, first and last seen times, highest level and facets
from remaining events. It removes empty issues. Delivered outbox records and
terminal redrive records (`delivered` or `dead_letter`) expire after seven
days. A WAL checkpoint and incremental vacuum follow retention changes.

Downloads stream without creating files in the live data directory.
Issue downloads and filtered exports capture the highest event row ID at the
start of the request. They stream earlier inserts in occurrence-time, event-ID,
then row-ID order. Later inserts are excluded even if backdated. Each batch
uses current issue status and skips rows deleted before that batch. A status
change can add or remove matching rows ahead of the cursor. Rows already read
into a batch can still be delivered. Slow clients apply stream backpressure,
and no SQLite read transaction spans batches or waits for network I/O.

The executable uses fixed [storage thresholds](../apps/server/src/retention/storage-budget.ts).
Above **4 GiB** of logical payloads it removes the oldest events first until
usage reaches **3.6 GiB**. History can therefore be shorter than 30 days.
The **5 GiB** live-directory budget includes SQLite, WAL, SHM and temporary
files. External backups need separate storage. At **4.75 GiB** physical usage
or below **256 MiB** free, the server attempts reclamation and blocks ingest
until it can establish safe headroom.

Cold start requires a successful retention scan. During a later scan,
writes can continue within measured headroom after accounting for outstanding
reservations. New rows beyond the scan boundary contribute their bytes at
commit. Updates and deletes invalidate scan progress. The physical monitor
retries an overlapping reading once. A second overlap blocks ingest until
a stable sample. Cleanup that changes retained data also gates writes.

Operator status reports usage, the oldest retained event, retention outcomes
and ingest availability. Readiness checks database access, migrations,
retention and storage safety. Liveness alone does not establish readiness.

## 9. Operator UI and APIs

The operator API provides issue and event reads, lifecycle changes, facets,
exports and delivery status. Find an exact occurrence with
`GET /api/issues/:id/events/by-id?eventId=<encoded SDK event ID>`.
Its numeric `id` is the row locator used in `GET /api/events/:id/download`.
The SDK identifier is `eventId`.

Repeated values within one facet are ORed. Different facets are ANDed.
The original `/api/issues` list and issue event routes retain their
`(last_seen, issue_id)` and `(occurred_at, event_id)` cursors.

### Investigating a matching event

The [operator read routes](../apps/server/src/api/operator-routes.ts)
serve the console. They are separate from the Sentry compatibility facade.

- `GET /api/operator/projects/:id/ingest-state` reports `waiting` before the
  first event on a new project, `received` after receipt, or `unknown` when
  historical evidence is unavailable. Retention does not reset this state.
- `GET /api/operator/project-counts` counts retained unresolved issues per
  project, including those archived in a browser.
- `GET /api/operator/issues` requires one project, a set of 2–20 distinct
  projects or explicit All. Each row identifies the latest matching event,
  its service and available culprit. Counts, activity and sorting describe
  matches. Retained totals describe the group. The cursor is bound to the
  ordering, scope, predicates and time window. An explicit refresh can move
  a relative window. Empty chart intervals cannot prove complete coverage.
- `GET /api/issues/:id?view=operator` is an opt-in operator read. Its
  `{ issue, groupValidator, agentTask? }` response is assembled in one SQLite read
  transaction and uses `Cache-Control: no-store`. The detail shape without
  `view=operator` is unchanged. The validator describes the issue group,
  not all response fields (such as delivery history), and is not an HTTP ETag.
- `GET /api/operator/issues/:id/history` takes the owning project. The
  selector follows matches by default and can compare all retained events.
  An exact link identifies an occurrence within its issue. A selection outside
  the filters is labelled. If the event has expired, the operator chooses
  whether to open the latest retained event.

The console verifies that the issue and the history have the same group
validator before showing occurrence evidence or enabling actions that depend
on the group. If the group changes between reads, the console refreshes the
full detail once without losing the selection. If it changes again, the
operator can refresh manually.

The selected ID, UTC time, release, environment, service and application
frames describe one event. Library frames expand separately. A log query
is a search for the operator to run in an external system. The console
does not retrieve log lines. **Download occurrence** returns one redacted
JSON record. **Download issue** streams the retained group as gzipped
NDJSON regardless of the active filters. For a subset, use the filtered
export API. [Streaming and retention rules](#8-storage-and-retention)

### Local and shared actions

Applied filters and search text are visible in the URL. Saving a view with
free text requires explicit consent. Distinguish these stores:

- **Shared library.** Signed-in web and Android clients share saved views and
  favorite projects per Google account. `GET /auth/library` returns
  `{revision, views, favourites}`. A `PUT` submits the whole library with the
  last read revision. Success increments it. A stale write returns `409` and
  the current library. Review the refreshed state before retrying or discarding
  a pending draft. A failed read does not establish an empty library.
- **Account preferences.** Theme and sidebar expansion follow the account.
  The legacy `lastScope` field remains supported. When an account key is
  available, a browser can seed its initial local selection from that field.
  Subsequent selections stay in that browser for that account. Android stores
  its own active, last single and last multi-project selections.
- **Local state.** Recent projects and archive markers stay local. Without
  account synchronization the web console keeps preferences in browser
  storage. Importing eligible legacy browser views into the shared library
  requires an explicit action. Existing names are skipped and including
  search text is opt-in.

See [two-client coverage](../apps/server/src/auth/operator-library.test.ts)
and the [state ownership map](architecture.md#trace-an-investigation).

**Archive here** hides the current generation from the local Open list.
**All** and **Hidden on this browser** keep it accessible. Resolution clears the
marker when observed. A later generation surfaces again. Archiving has
no effect on delivery, retention or shared status.

The console requires one unambiguous, enabled project for shared issue
changes. Resolve, Reopen and Delete affect whole groups, including events
outside a filter. Each request from the console carries the group's
`If-Match` validator. A stale validator returns `412` without applying the
change. Existing API callers can omit the header. Batch results report
individual outcomes. Recheck uncertain outcomes before trying again.

### Agent queue

The web console and Android share one queue without priorities. In one
enabled project, **Send to agent** creates a task for the current open issue
generation. The task references the selected occurrence, even if it is older.
List actions use each row's latest matching occurrence. The web batch action
checks each row individually. A later occurrence never changes the reference.
Only one task per issue can be active. A regression requires a new decision.

The task and issue have separate states. A human can edit instructions while
the task is `queued` or `blocked`, retry a blocked task, or cancel active work.
Resolving an issue cancels any active task. Cancellation invalidates the
claim. Work already started outside SentryBox may continue. A new assignment
after cancellation or deployment creates a separate task.

- `POST /api/issues/:id/agent` requires a human or trusted local operator,
  the current group `If-Match` validator, and the selected event ID for a
  new assignment. Reassignment also requires the previous task ID for that
  generation. Changes to a task require its ID and revision. Refresh on
  `409` or `412` and review the current state before retrying.
- `GET /api/operator/agent-queue` accepts a project, project set or All,
  plus optional environment and status filters. Pages contain up to 100
  tasks in ascending ID order. Pass `nextAfter` as `after` for the next page.
  A skill must request one enabled project at a time. The
  [skill](../skills/sentrybox-events/SKILL.md#agent-queue) defaults to
  `queued` tasks for its repository and fetches all pages. An explicit
  `queue --all-projects` read collects every enabled project's queue in task
  ID order, even outside a checkout. Global snapshots allow evidence reads.
  Claims still require a fresh read for an explicitly mapped repository.
- `GET /api/operator/agent-queue/:id` returns `{v:1,task}` to human or
  trusted local operators. A link such as `/?agentTask=42` selects one
  positive task ID through sign-in and reload, even after reassignment.
  The linked view is read-only. Fetch the exact occurrence via
  `GET /api/issues/:issueId/events/by-id?eventId=…&taskId=42`. The match
  includes the original row, SDK ID, issue, project and environment.
  Missing evidence leaves the task readable. Permanent deletion gives
  `404`. Neither GET changes the queue or confirms receipt.
- Only a skill installation can call
  `POST /api/operator/agent-queue/:id/{claim,progress,block,complete}`.
  A successful claim sets `in_progress` for 30 minutes. Progress renews
  that lease. Subsequent writes require the same installation, a private
  claim token, matching scope and current revision. An expired task becomes
  available again. Blocking requires a reason. Completion records
  `deployed` and leaves the issue open. SentryBox does not schedule an
  agent, execute fixes or verify deployments.

Retention can remove an occurrence while the group is still open. In that
case the task reports missing evidence. The task-bound lookup checks the
original event row so a reused SDK ID cannot substitute another event.
Expiry of the whole issue cancels active work. Task identifiers, operator
name, times, status, instructions and the latest status note survive normal
retention. The queue stores no copy of the title or payload. Permanent
issue deletion also erases that issue's tasks. Instructions and status notes
are shared plain text, limited to 2,000 characters. Keep secrets and personal
data out of both.

### Task email

#### Owner settings

Ordinary login still requests `openid email profile`. With Google mode and
the Internet operator enabled, the server matches the signed-in issuer,
subject and exact verified sender address to a [protected binding](examples/intexuraos-home-dev/runbooks/operations.md#configure-dotmail).
Only that owner can inspect mail settings or approve delivery. No request
can specify an address. Browser mutations retain the normal origin and CSRF
checks. The following [routes](../apps/server/src/dotmail/routes.ts) are
relative to `/api/operator/dotmail`.

- `GET` on the base path returns `{v:1,available:false}` for other operators
  or unavailable configuration. Owner status adds sender, recipient, connection
  state, setup URL, mode, default, `bindingVersion`, reason and last test
  result. No credential is returned.
- `POST /connect`, `/test` and `/disconnect` each take `{bindingVersion}`.
  Only the Internet operator browser can start consent. It receives a URL
  and a transaction cookie. The existing Google callback checks the same
  session, binding and separate [OAuth transaction](../apps/server/src/dotmail/oauth.ts)
  for `openid email` and `gmail.send`. Success enables tests only.
  A test reserves a code before sending and is limited to one per minute.
  Disconnect removes the local grant. Test and disconnect return updated
  owner status.
- `POST /mode` takes `bindingVersion`, `mode` (`off`, `test` or `active`)
  and boolean `notifyByDefault`. It returns updated owner status. A changed
  setting advances the version. Only an active connection can preview and
  approve assignments.

#### Approve one revision

Preview and confirmation require the current issue `If-Match`. Refresh
and review on stale issue (`412`) or conflicting decision (`409`).

1. `POST /preview` takes `{bindingVersion,issueId,eventId,instructions?}`
   for a new assignment or `{bindingVersion,taskId,revision}` for a queued
   task. It returns `{v:1,previewId,expiresAt,notice}`. A preview is scoped
   to one session and purpose. It is single-use, expires in five minutes
   and sends nothing.
2. For a new task, add `notifyDjango: {bindingVersion,previewId}` only to
   the `enqueue` action on `POST /api/issues/:id/agent`. The task and intent
   commit together or both fail. The response remains `{v:1,task}`.
   Omission always means queue only, regardless of the account default.
3. For an existing task, `POST /tasks/:id/send` takes
   `{revision,bindingVersion,previewId}`. One delivery ID identifies a task
   revision and binding version. Retrying `held`, `rejected` or `unknown`
   on that pair requires a fresh preview plus `deliveryId` and
   `expectedAttempt`. It advances the attempt. A new revision or binding
   requires separate approval and a new ID. Pending, sending and accepted
   deliveries cannot be retried. A live submission blocks overlapping sends.

`GET /tasks/:id` returns `{v:1,delivery}` with the latest result for this
owner, possibly from an earlier revision or settings version, or `null`
when none matches. The send command returns the same shape. A delivery
includes `deliveryId`, `taskId`, `revision`, `bindingVersion`, `status`,
`attempt`, `reason`, `gmailId`, `sentAt` and `nextAttemptAt`.

#### Content and outcomes

The [message](../apps/server/src/dotmail/render.ts) uses one model for plain
text and escaped HTML. The assignment subject contains a fixed prefix, project
slug, task ID and revision. The body adds project name, environment, optional
release, issue and generation, selected event ID and time, group count at
preview, optional exception type and a description of up to 512 characters.
The operator's instructions appear separately, up to 2,000 characters, with
an explicit empty state. A fixed HTTPS task link and delivery ID complete
the message. [Field checks](../apps/server/src/dotmail/notice.ts) reject
suspected secrets, paths, links, header lines and unsupported text. No
silent truncation is allowed. The server reads the redacted summary only.
Keep exports, stack traces, request metadata and credentials out of the
instructions. Treat all free text as untrusted even after review.

The [sender](architecture.md#trace-a-task-notification) moves a due
`pending` intent to `sending` under a 60-second lease. It holds changed
approvals, inactive bindings and missing evidence (`held`). Only explicit
rate limits allow automatic retries, at most two per approval after 30 and
60 seconds respectively or a longer provider delay. Definite refusal or
exhausted rate retries require attention (`rejected`). A lost submission
response, expired lease, spent attempt or success without a Gmail ID gives
`unknown`. Never replay it automatically. `accepted` records a Gmail ID
and time. External receipt and exactly-once delivery remain unproven.

#### Verify a notice privately

Only a private skill credential can read
`GET /api/operator/dotmail/notices/:deliveryId?taskId=42&revision=1`.
The [receiver](../apps/server/src/dotmail/receiver.ts) requires an accepted
delivery for those identifiers, the active binding, enabled project,
unresolved generation, current queued revision and original evidence.
A claim advances the revision. When the claim expires, the queue and
receiver both treat the task as queued again. The old notice stays invalid.
The owner must preview and approve the current revision separately, and
Gmail must accept that delivery before the receiver can read it.
Success returns `{v:1,deliveryId,projectId,task}` with assignment identifiers,
project, environment, status, availability and instructions. It exposes no
mailboxes, Gmail result or claim authority. Unavailable or mismatched
notices give `404`, changed or claimed tasks `409`, and missing evidence
`410`. The [notice command](../skills/sentrybox-events/SKILL.md#verify-a-dotmail-assignment)
checks repository mapping, reads the task-bound event and rechecks the
notice. Identify work by installation origin and task ID across all signals.
A claim still requires a separate fresh repository queue read.

### Runtime project creation

The operator listeners expose a read-only `GET /api/projects` catalogue.
The human and local response lists projects even before their first event
and includes a `canCreate` capability flag. The private skill response lists
only project slugs and enabled states. Neither response contains DSNs,
provision credentials, or issue facet counts. The public receiver and the
scoped worker facade do not expose this endpoint.

Where explicitly enabled, `POST /api/projects` accepts a JSON object with
required strings `slug` and `name` and an optional `environment` string.
Only `staging` (the default) and `prod` are accepted. Unknown and duplicate
fields return `400`. Each environment requires its own provision token.
A wrong-scope token returns `403`. Requests must supply the exact
`Origin` and `Host` of the selected operator listener and a client-generated
lowercase UUIDv4 `Idempotency-Key`. With a Google session, send the grant in
`X-SentryBox-Provision-Token` and the session CSRF value in `X-CSRF-Token`.
In the local profile use `Authorization: Bearer …` for the grant.

A successful response contains
`{project:{id,slug,name,enabled},ingest:{environment,url,dsn}}`. The caller
must protect the response; the endpoint does not cache it. The provision
grant authorizes project creation, not ingestion or worker access. The DSN
accepts events only for the selected project and environment. Each call creates
one project with one key, no forwarding, no webhooks and no browser origins.
Use distinct slugs and operation IDs for separate environments. The dashboard
and catalogue flag `canCreate` cover staging. Production creation requires the
API and a separately enabled production grant. The provision-only CLI
requires the local profile.
See [two-project setup](examples/intexuraos-home-dev/runbooks/onboard-application.md#two-environments-through-the-private-api).

The database commits the new project, key and immutable creation receipt
together. The existing public receiver uses that committed binding on its
next request without reload. A same-request eligible retry may recover the
original DSN (`200` on replay, `201` on creation). Explicit and omitted `staging`
are equivalent. A change of environment with the same operation ID returns
`409` when authorized for that environment. A conflicting slug, changed request or receiver,
or a rotated or revoked key cannot yield another DSN via that request.
The same SQLite transaction checks configured project IDs and slugs for
conflicts before writing. Disabling creation leaves existing bindings intact.
