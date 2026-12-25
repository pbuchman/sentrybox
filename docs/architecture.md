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

Both React clients share the [design system](design-system.md) and API
types. The [entry point](../apps/web/src/main.tsx) selects a client at
build time. Check both rendered clients when a shared component changes.

- [Browser startup](../apps/web/src/browser-main.tsx) connects session and
  preference state to the [console](../apps/web/src/app.tsx). The
  [server build](../apps/server/package.json) copies the web output into
  `dist/private-ui`. The [login page](../apps/server/src/auth/login.ts)
  is generated separately on the server.
- The [mobile build](../apps/web/vite.config.ts) loads the Android
  [entry point](../apps/web/src/mobile/start.tsx). The [sync step](../apps/mobile/scripts/sync.mjs)
  checks the local bundle before Capacitor packages it with a
  [native bridge](../apps/mobile/android/app/src/main/java/com/sentrybox/mobile)
  for sessions, transport, alerts and updates. Updating the server cannot
  replace these embedded screens on an installed device.

Google mode uses a [separate SQLite session store](../apps/server/src/auth/sessions.ts)
for human sessions, account preferences, the operator library and push subscriptions.
For a missing view, check the signed-in account and library revision, then the
[client's pending draft](../apps/web/src/api/use-library.ts). For a different project
selection, inspect [browser](../apps/web/src/preferences.ts) or
[Android](../apps/web/src/mobile/scope.ts) state on the affected device.
Neither problem calls for resetting the event database.

## Trace a Dot assignment

1. Web and Android share the [dialog](../apps/web/src/components/dot-assignment.tsx)
   and [API client](../apps/web/src/api/dotmail.ts). A confirmation fixes the
   project, issue, environment, event, group validator and settings version.
2. The [owner route](../apps/server/src/dotmail/routes.ts) checks session
   identity. The [assignment service](../apps/server/src/dotmail/assign.ts)
   validates the occurrence and commits an `unknown` decision in SQLite before
   network access. The record pairs a client replay key with a server-generated
   ID for the message and skill. A [unique index](../apps/server/src/storage/migrations/016_dot_assignments.sql)
   blocks concurrent sends for that issue generation.
3. The [Gmail client](../apps/server/src/dotmail/gmail.ts) refreshes access,
   verifies the sender and rechecks the decision inputs before one submission
   in the same HTTP request. The [protected store](../apps/server/src/dotmail/grants.ts)
   holds the encrypted binding and grant outside the event database. No
   transaction spans the network call. No background process submits mail.
4. The [decision record](../apps/server/src/storage/dot-assignments.ts)
   supplies the outcome for [operator views](../apps/server/src/api/dot-status.ts).
   The [private read](../apps/server/src/dotmail/receiver.ts) checks the current
   recipient and joins the original event row for the [skill](../skills/sentrybox-events/SKILL.md#verify-a-dot-assignment).
   The email link opens the issue in the console.

See the [Dot contract](specification.md#dot-assignments) for failure behavior.
The webhook dispatcher and Android push delivery remain independent.

## Deployment boundaries

[Standalone](examples/standalone/README.md) and [Home Dev](examples/intexuraos-home-dev/README.md)
use the same product with distinct installation assumptions. [Administration scripts](../scripts/admin)
manage protected operations. [Deployment controls](../deploy/home-dev) run outside
the application process. Follow the [operations guide](operations.md) for release,
activation, rollback and evidence responsibilities.
