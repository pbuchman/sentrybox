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
[Gmail grant for Dot](#dot-assignments) has a separate owner and lifetime. The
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
- request, trace, task and dispatch-attempt identifiers selected from safe aliases.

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
deliveries. Event retention can leave assignment instructions and archived
history in place. Review the separate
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
- **Schemas 14 and 15** introduced the former task and mail delivery tables.
- **[Schema 16](../apps/server/src/storage/migrations/016_dot_assignments.sql)**
  archives every earlier task and delivery in `dot_legacy_archive`. The
  transaction checks both counts before dropping the old tables. No history
  becomes an active assignment. The archive has no submission path.
  An in-place [grant upgrade](../apps/server/src/dotmail/grants.ts)
  keeps the configured sender, recipient and valid Gmail grant with Dot Off.
  See [restore precautions](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#restore-event-data-with-a-fresh-session-directory)
  before opening any older checkpoint.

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
  pending deliveries, Dot decisions and archived history in one transaction.
  A later matching event creates a new issue.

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
failures. Automatic retries reuse the stored destination, delivery ID, body
and signature. See the [Sentry payload contract](reference/sentry-compatibility.md).

After fixing the cause of a dead-lettered delivery, an operator can request a
[manual redrive](../apps/server/src/webhooks/dispatcher.test.ts) with
`POST /api/webhook-deliveries/:id/retry` using the original outbox row ID.
The server queues one attempt with a new delivery ID, the current live
destination and the original body signed with the current secret. A `202`
confirms queuing. A failed attempt ends in `dead_letter` without automatic
backoff. The original delivery record stays unchanged.

Android push uses a [separate queue](../apps/server/src/push/queue.ts).
Creation and regression each record one alert per issue generation,
independent of webhook configuration. Delivery requires a configured sender
and opted-in devices. Provider acceptance alone cannot establish that the
phone received or displayed the alert. Neither notification path creates
a [Dot assignment](#dot-assignments).

The [mobile alert routes](../apps/server/src/push/routes.ts) require a native
session. `GET` and `PUT /api/mobile/subscriptions` read and replace the
account's selected project and environment pairs. `PUT` and
`DELETE /api/mobile/device` register and remove an individual installation.
Delivery attempts are limited to 24 hours after receipt. Opening an alert
uses `GET /api/mobile/alerts/:id`. An entitled account receives the
original project slug, issue ID and event ID. Missing entitlement returns
`404`. An entitled lookup of an absent or expired alert returns `410`.
The 30-day alert age limit does not guarantee that the event is still retained.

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
- `GET /api/operator/dashboard` accepts a project scope and optional
  environment filters. The [dashboard](../apps/server/src/api/operator-dashboard.ts)
  counts open issues across all time. New and Reopened count still-open
  groups by their current generation's transition in the last 24 hours.
  Event counts and hourly bins use receipt time and include resolved groups.
  The response includes the interval boundaries, per-environment counts,
  recent activity, priority issues and frequent issues.
- `GET /api/operator/issues` requires one project, a set of 2–20 distinct
  projects or explicit All. Each row identifies the latest matching event,
  its service and available culprit. `matchingLevel` is the highest severity
  among matches, which may come from an earlier event. Retained totals and
  `highestLevel` describe the group. The cursor is bound to the
  ordering, scope, predicates and time window. An explicit refresh can move
  a relative window. Empty chart intervals cannot prove complete coverage.
  Ordinary windows use occurrence time. For a dashboard drill-down pass
  the dashboard's `asOf` and `window=24h` with either `activity=received`
  for receipt time or `attention=created` or `attention=regressed` for the
  transition window. A transition selects groups and can include older
  retained events received before the cutoff.
- `GET /api/issues/:id?view=operator` is an opt-in operator read. Its
  `{ issue, groupValidator, dot? }` response is assembled in one SQLite read
  transaction and uses `Cache-Control: no-store`. The detail shape without
  `view=operator` is unchanged. The validator describes the issue group,
  not all response fields (such as delivery history), and is not an HTTP ETag.
- `GET /api/operator/issues/:id/history` takes the owning project. The
  selector follows matches by default. Android requests `mode=all` and
  the web console lets the operator switch to all retained events.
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
`GET /api/export` route. See [streaming and retention rules](#8-storage-and-retention).

### Local and shared actions

The web console shows applied filters and search text in the URL. Saving
a view with free text requires explicit consent on both clients. Distinguish
these stores:

- **Shared library.** Signed-in web and Android clients share saved views and
  favorite projects per Google account. `GET /auth/library` returns
  `{revision, views, favourites}`. A `PUT` submits the whole library with the
  last read revision. Success increments it. A stale write returns `409` and
  the current library. Review the refreshed state before retrying or discarding
  a pending draft. A failed read does not establish an empty library.
  Both clients confirm a saved view removal with its name and storage scope.
  Match name, parameters and search inclusion again before removing it.
  Reject a retried removal of a changed record with a reused name. The
  operator must discard that draft and review the current record.
- **Account preferences.** Web theme and sidebar expansion follow the account.
  The legacy `lastScope` field remains supported. When an account key is
  available, a browser can seed its initial local selection from that field.
  Subsequent selections stay in that browser for that account. Android stores
  its own theme and active, last single and last multi-project selections.
- **Local state.** Recent projects and archive markers stay local. Without
  account synchronization the web console keeps preferences in browser
  storage. Importing eligible legacy browser views into the shared library
  requires an explicit action. Existing names are skipped and including
  search text is opt-in.

See [two-client coverage](../apps/server/src/auth/operator-library.test.ts)
and the [state ownership map](architecture.md#trace-an-investigation).

**Archive here** on the web and **Hide on this device** on Android hide the
current generation from the ordinary local Open list. Use **All** or
**Hidden on this browser** on the web, or the [Android hidden issues list](android.md#triage-on-the-phone),
to find it again. Dashboard counts include locally hidden issues. Resolution
clears the marker when observed. A later generation surfaces again.
Archiving has no effect on delivery, retention or shared status.

The console requires one unambiguous, enabled project for lifecycle
changes. Resolve, Reopen and Delete affect whole groups, including events
outside a filter. Each request from the console carries the group's
`If-Match` validator. A stale validator returns `412` without applying the
change. Legacy lifecycle callers can omit the header. The
[native session guard](../apps/server/src/auth/mobile.ts) requires it for
Resolve and Reopen (`428` if missing) and excludes deletion, provisioning,
downloads and webhook retries. Batch results report individual outcomes.
Recheck uncertain outcomes before trying again.

### Dot assignments

#### Owner settings

The [runtime](../apps/server/src/runtime.ts) requires Google authentication
and the Internet operator for Dot. The [binding](examples/intexuraos-home-dev/runbooks/operations.md#configure-dot)
matches one Google issuer, subject and exact verified sender. Ordinary login
grants no Gmail access. The [settings routes](../apps/server/src/dotmail/routes.ts)
use `/api/operator/dotmail` as their base.

- `GET` returns `{sender,recipient,connected,enabled,bindingVersion,lastSentAt}`
  for the owner, or `{available:false}` when unavailable. The recipient
  and last acceptance time can be null. The time covers the current owner
  and recipient version.
- `POST /connect` takes `{bindingVersion}` from the public operator browser.
  [Offline consent](../apps/server/src/dotmail/oauth.ts) requests `openid`,
  `email` and `gmail.send`. A single-use transaction binds the session, owner,
  settings version and browser for ten minutes. The callback returns to
  `/?settings=dot`. Android uses the browser for consent.
- `POST /settings` takes `{bindingVersion,recipient,enabled}`. The owner
  needs an active grant and one valid `@dotmail.com` address of at most 254
  characters, including the domain. Saving advances the settings version.
  Changing the address also advances the recipient version, even if the
  owner switches back later. Off retains both the grant and address.
- `POST /disconnect` takes `{bindingVersion}` and removes local consent.
  Both disconnection and fresh consent leave Dot Off. Settings and
  disconnection return updated settings. None of these actions sends mail.

#### Confirm and send

`POST /api/issues/:id/dot` requires the owner, a connected and enabled
binding, a single strong `If-Match` group validator and a JSON object with
`id` (fresh UUIDv4), `projectId`, `environment`, `eventId`, `bindingVersion`
and `instructions` (null or up to 2,000 characters after trimming). A new
decision requires an unresolved issue, an enabled project and the retained
occurrence in that scope. A missing validator returns `428` and a stale one
returns `412`. A stale binding or conflicting decision returns `409`.

The [assignment service](../apps/server/src/dotmail/assign.ts) records
the current generation, physical event row, SDK ID, instructions and
owner and recipient references before provider access. Only one accepted
or uncertain decision may occupy a generation. A matching duplicate can
return the stored result without a second send. The service rechecks the
session, binding, validator and evidence after refreshing sender identity.

The client's `id` identifies the confirmation for replay. The server generates
and stores a separate random UUIDv4 (`assignment_id`) for the email and private
skill read. Permanent issue deletion removes both references. Reusing the
client key after deletion cannot redirect an old email to a new issue.

The [message](../apps/server/src/dotmail/render.ts) contains the assignment
ID, project, issue number, environment, event time, description, occurrence
count, optional release and exception, instructions and an HTTPS link to
the issue. The link carries no credentials. Plain text and escaped HTML
use the same [checked summary](../apps/server/src/dotmail/notice.ts).
The description uses the selected event’s message. If the message is blank
or exceeds 512 characters and contains LF (including CRLF), the server uses
that event’s title and omits the entire message from the email. It compares
the original message again before submission. The assignment still points
to the same event row. Oversized single-line messages remain unsupported.

The chosen description must pass the same checks in either case. It can
contain up to 512 characters and a second line such as `SYNC / configuration`.
After LF or CRLF,
the line must match `[A-Z][A-Z0-9_-]{0,63} / [a-z][a-z0-9_-]{0,63}`.
The server checks the summary and both labels individually and together,
then preserves the original description in both parts of the email.
No other field gains this exception. Unsafe or unsupported fields block
submission before Gmail access. These checks cannot
identify all sensitive data.

The result is `{id,outcome,sentAt}`. It echoes the client ID. The time is
null unless Gmail accepted the submission. The [provider client](../apps/server/src/dotmail/gmail.ts)
makes at most one send request, with no background retries.

- `accepted` requires Gmail success with a valid message ID. It establishes
  neither receipt nor action by Dot.
- `rejected` covers a safe stop before submission or a definite refusal.
  Review the problem and obtain a fresh confirmation with a new ID.
- `unknown` covers interrupted decisions and ambiguous responses, including
  a timeout during submission or an unconfirmed local result. Check the
  [recovery procedure](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#recover-dot).
  An unknown result blocks a new assignment for that generation.

#### Read status and evidence

Only an enabled, connected owner with a valid recipient sees `dot` on
operator rows and detail. Its `{id,status}` gives the client confirmation ID
and current generation's status, `assigned` or `unknown`. Detail adds
`instructions`, null when absent or from an earlier recipient version.
If a different owner binding recorded the blocking decision, both views
return only `{status:"unavailable"}`. Neither client offers another assignment.
See [restore precautions](examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#restore-event-data-with-a-fresh-session-directory).

Repeats leave the chosen event unchanged.
Resolution blocks private assignment verification. A manual reopen keeps
the generation. A regression starts a new one.

Only the private `skill` machine client can read
`GET /api/operator/dotmail/assignments/:id`. The [receiver](../apps/server/src/dotmail/receiver.ts)
requires the emailed UUIDv4, Gmail acceptance, active owner and recipient version,
enabled project, current open generation and original retained occurrence.
The reply includes `v:1`, assignment ID, project slug and ID, environment,
issue ID, generation, event ID, instructions and event. An unavailable
assignment returns `404`. Ordinary retention can leave the decision intact
after the event expires. Reusing the SDK event ID cannot replace that row.

The [events skill](../skills/sentrybox-events/SKILL.md#verify-a-dot-assignment)
requires a unique repository mapping. Reading evidence grants no execution
or resolution authority.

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
Use distinct slugs and operation IDs for separate environments. The web
console and catalogue flag `canCreate` cover staging. Production creation requires the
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
