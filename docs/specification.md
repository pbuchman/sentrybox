# SentryBox product and architecture contract

**Status:** Active product contract

This document defines the stable, deployment-neutral behavior of SentryBox.
The [Sentry compatibility page](reference/sentry-compatibility.md) is normative
for every Sentry-shaped protocol, API, webhook, and MCP claim. Concrete hosts,
tenant configuration, installation paths, and operating commands belong to an
example deployment rather than this contract.

## 1. Product scope

SentryBox is an independent, self-hosted error tracker for teams that want to
keep application failure data under operator control. It accepts the supported
Sentry Envelope event flow, applies server-side redaction and bounds, groups
events into issues, retains them in local SQLite storage, and exposes a private
operator UI/API. It can notify one configured automation workflow when an issue
is created or regresses.

The product supports multiple projects and environments. It provides:

- public, write-only error-event ingest;
- private issue investigation and lifecycle management;
- project, release, environment, service, level, and status filtering;
- redacted event and issue downloads plus filtered export;
- bounded retention and live-data-directory safety;
- durable, signed issue-transition delivery; and
- private health, status, and metrics surfaces.

SentryBox does not aim to reproduce the Sentry platform. Tracing, transactions,
spans, sessions, profiles, replay, feedback, symbolication services, source-map
processing, team/account management, a complete Sentry API, and generic alert
configuration are outside the product scope. Full application logs remain in an
external logging system; SentryBox stores only admitted diagnostic events.

## 2. Architecture and trust boundaries

One server process owns two independently registered HTTP applications and one
SQLite database:

```text
Sentry SDKs --> public ingest listener --> authenticate + validate
                                             |             |
                                             |             +--> redact + normalize
                                             |                        |
                                      original Envelope               v
                                             |                 group + SQLite
                                             |                        |
                                             |            private UI/API, outbox, retention
                                             v
                          successful local processing + shadow enabled
                                             |
                                             v
                               configured legacy Sentry project
```

The public listener registers only Envelope `POST`/`OPTIONS` routes and minimal
liveness. It never registers reads, search, downloads, state changes, exports,
metrics, detailed readiness, webhook administration, or compatibility reads.

The private listener owns the operator UI, native API, downloads, system status,
metrics, readiness, and the narrow Sentry-shaped read facade. Network policy is
expected to expose it only to trusted operators. Private destructive requests
additionally require an allowed host/origin and JSON content type where applicable.

An optional worker listener serves the five compatibility GET routes and a
minimal readiness probe. It checks the configured project slug against the
stored project for every read. An unassigned worker can read no projects.

SQLite is the transactional boundary for event persistence, issue state,
retained aggregates, and webhook outbox creation. One application writer avoids
distributed coordination and keeps issue transitions and notifications atomic.

## 3. Product data model

| Entity           | Contract                                                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project          | Numeric DSN identity, slug, display name, and enabled state. Issue grouping never crosses a project boundary.                                                                                                        |
| Ingest key       | Public-key hash bound to exactly one project and environment, plus its browser-origin allowlist and trusted forwarding/webhook configuration. The key is an identifier and routing authority, not a secret.          |
| Event            | One admitted, normalized occurrence identified idempotently by `(project_id, event_id)`, with indexed facets, correlation fields, compressed redacted payload, receive time, and SDK occurrence time when preserved. |
| Issue            | A project- and environment-scoped fingerprint with lifecycle state, generation, retained counts, first/last seen, highest level, and retained facet aggregates.                                                            |
| Webhook delivery | Immutable serialized body and destination snapshot, signature, transition cause, retry state, attempts, and next-attempt time.                                                                                       |

Each issue belongs to one project and one verified environment. Release
remains a filterable facet. Missing releases and other nullable facets
remain explicitly unknown.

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

The ingest path has bounded body/decompression size, request time, concurrent
parsing, source cardinality, and global/source/project rate limits. Credentials,
origin, every event's environment and ID, storage admission, and complete
Envelope validity are checked before persistence, forwarding, or outbox
creation. An Envelope containing an invalid admitted event is rejected before
writing. Every admitted occurrence in a valid Envelope shares one SQLite
transaction with its issue changes, facet aggregates, and webhook outbox rows.
A write failure rolls back the Envelope and returns a retryable `503`.
Accepted, discarded, and grouping counters are recorded after successful
processing.

SDK retries with the same event ID are idempotent and do not increment the
occurrence count. Distinct event IDs remain distinct occurrences even when they
group into one issue. Exact transport states, item handling, admitted levels,
responses, and tested SDK versions are defined in
[Sentry compatibility](reference/sentry-compatibility.md).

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

**Upgrade to schema 11.** Back up SQLite before upgrading. The migration
permanently deletes issues with retained events in multiple environments,
including their occurrences, tags, facets, webhook deliveries and redrives.
It upgrades each remaining issue and its events in place using the stored
v1 digest. IDs, lifecycle state and delivery history survive the upgrade.
No notifications are generated by migration. An older runtime cannot open the
upgraded database. Use a compatible forward repair to preserve later writes.

Issue states are `unresolved` and `resolved`:

- The first occurrence creates an unresolved issue and increments generation.
- Repeated occurrences update retained counts and facets without generating a
  new issue transition.
- Resolve records the resolved state and time without deleting evidence.
- The first later occurrence atomically reopens a resolved issue and increments
  generation.
- Manual reopen changes state without pretending that a new occurrence arrived.
- Permanent delete removes the issue, occurrences, facets, and associated
  pending delivery state transactionally. A later matching event creates a new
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
failures. The private UI/status API exposes failed delivery state and supports
explicit redrive after correction. Retries reuse the exact persisted body and
signature. The only Sentry-shaped payload contract is defined in
[Sentry compatibility](reference/sentry-compatibility.md).

## 8. Storage and retention

SQLite uses WAL mode, foreign keys, a busy timeout, WAL auto-checkpoint,
incremental auto-vacuum, and ordered forward migrations. Facet, ordering, and
retention fields use indexed columns or facet rows. Normalized event payload
JSON is gzip-compressed; normal list and facet queries do not decompress it.
The optional text query uses `LIKE` matching over normalized issue and event
columns and is not described as an indexed lookup.

Retention is based on `received_at`, not an untrusted SDK timestamp:

- events older than 30 days are removed in bounded batches;
- after every batch, issue counts, first/last seen, highest level, and facets are
  recomputed from retained events;
- issues with no retained events are removed;
- delivered outbox records and terminal (`delivered` or `dead_letter`) redrive
  records expire after 7 days;
- WAL checkpoint and incremental vacuum follow mutating retention work; and
- downloads stream and do not create files in the live data directory.

Issue downloads and filtered exports capture the highest event row ID at the
start of the request. They stream earlier inserts in occurrence-time, event-ID,
then row-ID order. Later inserts are excluded even if backdated. Each batch
uses current issue status and skips rows deleted before that batch. A status
change can add or remove matching rows ahead of the cursor. Rows already read
into a batch can still be delivered. Slow clients apply stream backpressure,
and no SQLite read transaction spans batches or waits for network I/O.

Age retention is not a promise that every event remains for 30 days. A logical
payload high-water mark of 4 GiB triggers oldest-first eviction to a 3.6 GiB
target. The live data directory has a 5 GiB safety budget covering database,
WAL/SHM, temporary, and other live-data files. At 4.75 GiB physical usage, or
when free space falls below 256 MiB, storage becomes critical; SentryBox attempts
reclamation and rejects ingest when safety cannot be established. This budget
does not describe the size of an installation or external backup storage. See the
[storage workload and measured availability](reference/storage-workload.md).

The shipped executable uses these fixed thresholds and exposes no retention overrides.
The status API reports physical usage, logical payload bytes, oldest retained
event, retention outcomes, and whether ingest is accepting traffic.

## 9. Operator UI and APIs

The private operator surface answers three questions: what is failing, whether
it is a known issue, and which stored event evidence explains it. The issue list
and detail views expose precise relative and absolute times, retained counts,
facets, event evidence, lifecycle actions, downloads, and delivery state.

Native private API categories are:

| Category            | Capabilities                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Issues              | Cursor-paginated list/detail, combined filters, resolve, reopen, and permanent delete.                              |
| Events              | Cursor-paginated occurrences, normalized detail, and single-event download.                                         |
| Facets and exports  | Project/release/environment/service/level/status facets, issue download, and streaming filtered NDJSON gzip export. |
| System              | Detailed status, readiness/liveness, Prometheus metrics, and webhook redrive.                                       |
| Compatibility reads | The narrow, read-only Sentry-shaped facade defined by the compatibility matrix.                                     |

Repeated values within one facet are ORed. Different facets are ANDed.
The original `/api/issues` list and issue event routes retain their
`(last_seen, issue_id)` and `(occurred_at, event_id)` cursors.

### Investigating a matching event

The private [operator read routes](../apps/server/src/api/operator-routes.ts)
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
- `GET /api/issues/:id?view=operator` is an opt-in private read. Its
  `{ issue, groupValidator }` response is assembled in one SQLite read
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

Applied filters and search text are visible in the URL. With Google sign-in,
the theme, sidebar expansion and last project scope follow the account.
Other modes keep those preferences local. Saved views, recent projects and archive markers are local to the browser profile, origin
and data source. Saving a view with free text requires explicit consent.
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

The UI must remain keyboard-operable, use visible focus and semantic structures,
communicate severity without color alone, expose exact textual timestamps, and
require labelled confirmation for permanent deletion. Mobile operation must not
require horizontal page scrolling.

### Runtime project creation

The ordinary private operator listener exposes a read-only
`GET /api/projects` catalogue. It lists projects even before their first
event and includes a `canCreate` capability flag. It never contains DSNs,
provision credentials, or issue facet counts. The public receiver and the
scoped worker facade do not expose this endpoint.

Where explicitly enabled, `POST /api/projects` accepts a JSON object with
required strings `slug` and `name` and an optional `environment` string.
Only `staging` (the default) and `prod` are accepted. Unknown and duplicate
fields return `400`. Each environment requires its own provision token.
A wrong-scope token returns `403`. Requests require a single exact private
`Origin` and `Host`, a
separate `Authorization: Bearer …` provision grant, and a client-generated
lowercase UUIDv4 `Idempotency-Key`. A successful response contains
`{project:{id,slug,name,enabled},ingest:{environment,url,dsn}}`. The caller
must protect the response; the endpoint does not cache it. The provision
grant authorizes project creation, not ingestion or worker access. The DSN
accepts events only for the selected project and environment. Each call creates
one project with one key, no forwarding, no webhooks and no browser origins.
Use distinct slugs and operation IDs for separate environments. The dashboard
and catalogue flag `canCreate` cover staging. Production creation requires the
API or its CLI client and a separately enabled production grant.
See [two-project setup](examples/intexuraos-home-dev/runbooks/onboard-application.md#two-environments-through-the-private-api).

The database commits the new project, key and immutable creation receipt
together. The existing public receiver uses that committed binding on its
next request without reload. A same-request eligible retry may recover the
original DSN (`200` on replay, `201` on creation). Explicit and omitted `staging`
are equivalent. A change of environment with the same operation ID returns
`409` when authorized for that environment. A conflicting slug, changed
request or receiver, or a rotated
or revoked key cannot yield another DSN via that request. An operator update
to protected manifest settings can fence creation without fencing existing
ingest. Disabling creation leaves existing project bindings intact.

## 10. Operations and reliability

- `/health/live` reports process liveness only.
- Private readiness checks database access, migration completion, retention
  safety, and live-data storage safety.
- Private metrics cover ingest outcomes, parsing/grouping latency, retention,
  physical/logical storage, and webhook states.
- The service does not report its own failures into its own ingest path.
- Schema changes are forward migrations run under the deployment's exclusive
  update boundary.
- Application telemetry failure must not alter the monitored application's
  business response; SDK transport failures remain telemetry failures.
- Backups must be consistent SQLite copies, must not extend the event-retention
  contract, and must use storage outside the live data directory.

Deployment topology, supervision, reverse proxies, credentials, backup tooling,
and recovery commands are implementation choices documented by each deployment.
The current example is indexed under
[Example deployment and operations](README.md#example-deployment-and-operations).

## 11. Acceptance invariants

The following invariants define a conforming SentryBox release:

### Reporting and privacy

- The standalone HTTPS rehearsal checks exact event IDs using the pinned Node
  SDKs and Chromium browser SDK with their default transports. Tested versions
  and limitations are recorded in the [compatibility boundary](reference/sentry-compatibility.md).
- Project and environment authority comes from the verified ingest key; payload
  metadata cannot cross that boundary.
- Gzip and identity event Envelopes are bounded before persistence.
- Unsupported telemetry is never represented as stored error events.
- The same `(project_id, event_id)` is idempotent.
- No unredacted request body or original Envelope is persisted as product data.
- Downloads contain only the redacted normalized representation.

### Grouping and lifecycle

- Grouping never crosses projects or environments and remains explainable by a stored algorithm
  version.
- Equivalent events with different IDs can form one issue across releases
  within the same environment while remaining separate occurrences.
- Resolve preserves evidence; a later occurrence reopens atomically; permanent
  deletion removes the issue and its event data atomically.
- Retained issue aggregates describe only retained events.

### Access and APIs

- Public ingest exposes no event, issue, search, export, admin, metric, detailed
  status, or compatibility read.
- Private destructive requests enforce their host/origin/content-type guards.
- Unsupported Sentry-shaped API routes fail closed as documented.
- Combined filters and stable cursors cannot skip or duplicate rows within a
  consistent retained dataset.

### Storage and delivery

- Events beyond the age ceiling are removed, and budget pressure may remove the
  oldest events earlier.
- Ingest fails closed when live-data safety is unknown or critical rather than
  consuming the remaining disk.
- Issue transitions and their outbox records commit atomically.
- One issue generation creates at most one dispatchable notification; retries
  preserve body, signature, and delivery identity.
- Failed deliveries are observable and explicitly redrivable.

### Operations

- Liveness remains minimal and does not claim dependency readiness.
- Readiness does not report success when database, migration, retention, or
  storage safety is unknown.
- Operational logs and metrics do not expose secret values or normalized event
  payloads.
