# Architecture and data flow

[Project map](README.md) · [Product workflows](product.md) · [Contracts](specification.md) · [Test selection](testing.md)

One Node.js process owns the event database. [Runtime startup](../apps/server/src/runtime.ts)
assembles Fastify applications on distinct listeners, starts background work and
coordinates shutdown. The public SDK receiver, private operator, optional Google
Internet operator and optional scoped worker have [different trust boundaries](specification.md#2-architecture-and-trust-boundaries).
Keep those boundaries intact even where listeners share route implementations.

## Follow an Envelope

```mermaid
flowchart LR
  SDK --> Gate[Public ingest and key checks]
  Gate --> Parsed[Parsed event input]
  Parsed --> Projection[Normalize and redact]
  Parsed --> Base[Base fingerprint for admitted events]
  Projection --> DB[(SQLite transaction)]
  Base --> DB
  DB --> Outbox[Signed webhook dispatcher]
  DB --> Push[Android alert dispatcher]
  DB --> Reads[Operator and scoped reads]
```

- [Ingest](../apps/server/src/ingest/route.ts) owns request limits, authentication,
  environment validation and admission. [Protocol](../packages/protocol/src)
  owns decompression, item framing, field limits and redaction. Investigate a
  parsing failure here before changing the stored model.
- [Domain](../packages/domain/src) computes the base fingerprint from the
  parsed event input. The redacted projection is a separate input to storage.
  Inside the write transaction the [issue repository](../apps/server/src/storage/issue-repository.ts)
  scopes the fingerprint to the verified environment and applies lifecycle
  rules to current state for new occurrences. A retained retry takes the
  duplicate path. Transitions record outbox and mobile alert rows atomically.
- [Webhooks](../apps/server/src/webhooks) and [push](../apps/server/src/push)
  deliver outside the ingest transaction. The optional [migration forwarder](specification.md#migration-shadow-forwarding)
  separately handles original bytes. It bypasses local redaction.
- [Storage](../apps/server/src/storage) owns ordered schema changes, event projections,
  projects and receipts. [Retention](../apps/server/src/retention) recomputes
  aggregates after eviction and protects write headroom. Check both incremental
  updates and [recomputed aggregates](../apps/server/src/retention/aggregate-equivalence.test.ts)
  when changing persisted fields.

## Trace an investigation

```mermaid
flowchart LR
  Scope[Projects and filters] --> List[Matching issue rows]
  List --> Detail[Group detail]
  List --> History[Selected occurrence history]
  Detail --> Check{Same group revision?}
  History --> Check
  Check -->|Yes| Evidence[Display evidence and eligible actions]
  Check -->|No| Refresh[Refresh together once, then ask the operator]
```

[Operator queries](../apps/server/src/api/operator-routes.ts) feed the
[web API client](../apps/web/src/api) and [mobile screens](../apps/web/src/mobile).
Inspect the stored row, query filters, selection and validator before blaming the
renderer for inconsistent counts or evidence. The separate [Sentry read facade](../apps/server/src/sentry-api)
has its own response shapes and project restrictions.

[Browser startup](../apps/web/src/browser-main.tsx) connects session and preference
state to the [React application](../apps/web/src/app.tsx). Android packages mobile
React screens with a [native bridge](../apps/mobile/android/app/src/main/java/com/sentrybox/mobile)
for session storage, transport, alerts and updates. Compare both clients for changes
to shared API types or behavior.

Google mode uses a [separate SQLite session store](../apps/server/src/auth/sessions.ts)
for human sessions, account preferences, the operator library and push subscriptions.
For a missing view, check the signed-in account and library revision, then the
[client's pending draft](../apps/web/src/api/use-library.ts). For a different project
selection, inspect [browser](../apps/web/src/preferences.ts) or
[Android](../apps/web/src/mobile/scope.ts) state on the affected device.
Neither problem calls for resetting the event database.

## Trace delegation

```mermaid
flowchart LR
  Operator[Web or Android operator] --> Task[Issue generation and exact event]
  Task --> Queue[(Shared queue)]
  Queue --> Discovery[Read-only discovery]
  Discovery --> Mapping{Approved repository?}
  Mapping -->|No| Report[Report missing mapping]
  Mapping -->|Yes| Read[Fresh scoped read]
  Read --> Claim[Authorized skill claim]
  Claim --> Work[External work and verification]
  Work -->|Blocked or deployed| Queue
```

The [queue schema](../apps/server/src/storage/migrations/014_agent_tasks.sql)
preserves an occurrence reference independently of its payload. The
[queue API](../apps/server/src/api/agent-queue.ts) checks assignment,
scope, revision and lease ownership. [Task lifecycle](../apps/server/src/storage/agent-task-lifecycle.ts)
also interacts with resolution, retention and deletion. Trace a queue change through
the [client contract](../apps/web/src/api/agent-queue.ts), [shared UI](../apps/web/src/components/agent-queue.tsx),
mobile screens and [events skill](../skills/sentrybox-events/SKILL.md#agent-queue).
Keep task state separate from issue state and from creation or regression webhooks.

### Trace a task notification

The [owner's preview](../apps/server/src/dotmail/previews.ts) binds the
session, issue validator, settings version and selected evidence. Confirming
a new assignment commits the task and [delivery record](../apps/server/src/storage/migrations/015_agent_mail_deliveries.sql)
in one transaction. The event database stores references, a digest, preview
count and time, template version and delivery state. It holds no second
message body, mailbox configuration or Gmail credential.

The [sender](../apps/server/src/dotmail/sender.ts) wakes on startup, after
commit and to reconcile deadlines. It leases one due attempt and rebuilds
the approved content from the exact event row. A separate [protected store](../apps/server/src/dotmail/grants.ts)
holds the encrypted binding and offline grant alongside a record of spent
attempts. The [transport](../apps/server/src/dotmail/gmail.ts) reserves the
attempt there before provider access, verifies the sender and rechecks the
approval immediately before submission. No database transaction spans
network I/O. Only the matching lease can record the result.

The [human link and private notice read](specification.md#task-email) lead
back to the queue. Neither path bypasses the repository and claim checks
above. The sender runs only with Google authentication and the Internet
operator enabled. Failure of mail access leaves queue-only assignment available.

Each [Dotmail API client](../apps/web/src/api/dotmail.ts) runs at most two
background delivery checks at a time for the queue. Leaving the page drops
waiting checks. The Android bridge processes requests one at a time, so
each dispatched check counts toward the limit until it finishes. Opening
an issue and choosing **Check delivery** bypass the background queue.

## Deployment boundaries

[Standalone](examples/standalone/README.md) and [Home Dev](examples/intexuraos-home-dev/README.md)
use the same product with distinct installation assumptions. [Administration scripts](../scripts/admin)
manage protected operations. [Deployment controls](../deploy/home-dev) run outside
the application process. Follow the [operations guide](operations.md) for release,
activation, rollback and evidence responsibilities.
