# Sentry compatibility

**Status:** Normative

This page defines the Sentry interoperability boundary for SentryBox. A feature
is compatible only to the extent recorded here and covered by the repository's
source and tests. The standalone rehearsal runs the pinned Node and React SDKs with their default transports through the example HTTPS proxy and checks stored event IDs in the private API. The controlled Node emitter and captured browser Envelope remain separate protocol evidence. External MCP checks execute `@sentry/mcp-server@0.38.0`. [Standalone rehearsal](../../apps/web/e2e/standalone.integration.mjs)

The state labels mean:

- **Supported** — the described behavior is implemented and directly exercised.
- **Partial** — a narrow or lossy subset is implemented; the stated limits are
  part of the contract.
- **Not supported** — applications must not depend on this capability.

## Compatibility matrix

The [Python 3 example](../examples/standalone/send-error.py) uses the standard
library to send a single error Envelope over HTTPS. The
[runtime project rehearsal](../../scripts/acceptance/runtime-projects.integration.mjs)
checks its stored event IDs and project/environment pairs for `staging` and
`prod` after server recreation. This covers direct Envelope delivery only.
The Python Sentry SDK remains unverified.

| Area                 | State             | Normative boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SDK and DSN | **Supported** | Real `@sentry/node@8.55.0` and `@sentry/node@10.69.0` each capture and flush an exception using their default HTTPS transport with a generated DSN and matching environment. Node verifies Caddy's local CA. Chromium executes `@sentry/react@8.55.0`, raises an uncaught exception and sends it with the default browser transport. Playwright checks the exact allowed-origin event ID and the absence of the denied-origin event after flush. The synthetic browser context accepts the local certificate. Standard DSN project/key, query-string and `X-Sentry-Auth` authentication are accepted. |
| SDK and DSN | **Partial** | This evidence covers error capture at the listed versions. Browser trials use exact loopback origins in Chromium and disable automatic session tracking. Arbitrary applications, other SDKs, browsers, telemetry types and DSN-only migration across configurations require their own verification. The configured project/key pair determines the project and environment. The reference automation also exercises a custom transport, and protocol tests parse a captured browser Envelope. |
| SDK and DSN          | **Not supported** | Legacy `/store/`, minidump, Unreal, security-report, feedback, replay, and attachment endpoints are not implemented. SentryBox is not a drop-in Sentry replacement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Envelope             | **Supported**     | `POST /api/{projectId}/envelope/` accepts newline- or length-framed `event` items in identity or gzip request bodies, with or without `Content-Type`. The decompressed Envelope limit is 1 MiB; duplicate header fields, malformed framing, invalid JSON, and mismatched event IDs are rejected. Exact configured browser origins receive CORS support.                                                                                                                                                                                                                                                                                                                                         |
| Envelope             | **Partial**       | Only `event` items can be stored. Non-binary `transaction`, `span`, `session`, `sessions`, `client_report`, profile, replay, feedback, and unknown items are acknowledged and discarded so the SDK does not retry unsupported telemetry. `attachment` and any `application/octet-stream` item are rejected with `400` and are never stored.                                                                                                                                                                                                                                                                                                                                                     |
| Envelope             | **Not supported** | Traces, transactions, spans, sessions, profiles, replay, feedback, security reports, minidumps, and attachments are not SentryBox products, even when an unsupported JSON item receives a successful transport acknowledgement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Levels and responses | **Supported**     | `warning`/`warn`, `error`, and `fatal` events are stored. An event with no level and a non-empty exception is stored as `error`. A successful POST returns `200` with the Envelope event ID, or the first `event` item ID when the Envelope header omits one. A successful unsupported-only Envelope with neither ID returns `200` with `{ "id": "" }`. A successful preflight returns `204`. Protocol/authentication errors return `400`, size or decompression-limit errors `413`, rate/concurrency limits `429`, unavailable storage `503`, and an unexpected ingest failure `500`. Sentry error bodies are bounded and do not reflect event data. Retryable outcomes include `Retry-After`.                                                                                     |
| Levels and responses | **Partial**       | `trace`, `debug`, `info`, unknown levels, and level-less events without an exception receive a normal successful acknowledgement but are discarded and counted rather than persisted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Event fidelity       | **Partial**       | SentryBox stores a bounded, redacted diagnostic projection rather than the original event. From `exception.values`, normalization retains only the first meaningful entry and its bounded frames. Later meaningful exception-chain entries are discarded; only their count and the `exception_chain` truncation reason are retained. Breadcrumbs, selected tags and contexts, release, environment, platform, logger, server name, and correlation identifiers are retained within documented limits. Numeric SDK timestamps are not promoted to the canonical occurrence time and therefore fall back to SentryBox receipt time; only string timestamps are preserved. Top-level `request` is not retained; a `contexts.request` object is sanitized and retained. `tags.service` remains a tag and can influence grouping, but it is not promoted to the canonical service facet; `server_name` supplies that facet. |
| Event fidelity       | **Not supported** | Byte-for-byte event preservation, complete Sentry event interfaces, source-map processing, symbolication services, and Sentry-identical grouping are not provided. SentryBox does not use the same grouping as Sentry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| UI and API           | **Supported**     | The private SentryBox UI and native API provide issue lists/details, occurrence reads, facets, filters, resolve/reopen/delete, redacted downloads/exports, system status, health, metrics, and webhook redrive. They are SentryBox interfaces, not copies of the Sentry product.                                                                                                                                                                                                                                                                                                                                                                                                                |
| UI and API           | **Partial**       | The Sentry-shaped facade has exactly five successful, trailing-slash `GET` route patterns: `GET /api/0/organizations/{org}/issues/{issueId}/`, `GET /api/0/organizations/{org}/issues/{issueId}/events/latest/`, `GET /api/0/organizations/{org}/issues/{issueId}/events/{eventId}/`, `GET /api/0/organizations/{org}/issues/{issueId}/events/`, and `GET /api/0/projects/{org}/{projectSlugOrId}/`. It exposes only fields needed by the tested reads.                                                                                                                                                                                                                                         |
| UI and API           | **Not supported** | The Sentry UI and complete `/api/0` surface are not implemented. Every other `/api/0` method or route, a missing required trailing slash, and a resource outside the configured organization/project membership return a structured `404`.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Webhook              | **Partial**       | One Sentry-shaped `event_alert` / `triggered` contract is implemented for the current Code Agent consumer. It sends the [exact JSON issue/event shape and required headers](#webhook-event-alert-contract), including the authoritative ingest environment and any retained task, dispatch-attempt, and trace correlations. New and regressed issue generations use the same action; repeated occurrences do not each alert.                                                                                                                                                                                                                                                                                                                       |
| Webhook              | **Not supported** | Generic Sentry webhook resources/actions, Sentry webhook administration, and arbitrary downstream payload schemas are not implemented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| MCP reads            | **Partial**       | SentryBox does not bundle an MCP server. Compatibility tests launch the external pinned `@sentry/mcp-server@0.38.0` against the private five-route facade and verify only `get_issue_details` and `search_issue_events` through `execute_sentry_tool`, with inspect skills enabled and Seer disabled.                                                                                                                                                                                                                                                                                                                                                                                           |
| MCP reads            | **Not supported** | Other MCP package versions, tools, writes, Seer/autofix, replay, and access beyond the five-route facade are outside the compatibility contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Retention            | **Supported**     | The sweeper removes events older than 30 days by SentryBox `received_at`, recomputes issue aggregates from retained events, and removes empty issues. It removes delivered outbox rows and terminal (`delivered` or `dead_letter`) redrive rows after 7 days.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Retention            | **Partial**       | Thirty days is an age ceiling, not guaranteed history. Storage-budget eviction can remove the oldest events earlier, so the available history is up to 30 days.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Storage              | **Supported**     | Normalized, redacted event payloads and issue state are stored in local SQLite with WAL, foreign keys, indexed facets, retention accounting, checkpointing, and incremental vacuum. Downloads stream without creating export files in the live data directory.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Storage              | **Partial**       | The 5 GiB value is a safety budget for the live data directory—database, WAL/SHM, temporary files, and other live-data contents—not a total installation limit. Logical payload cleanup starts above 4 GiB and targets 3.6 GiB; physical usage becomes critical at 4.75 GiB, and ingest also fails closed when free space is below 256 MiB. External backup storage is outside this budget.                                                                                                                                                                                                                                                                                                     |
| Storage              | **Not supported** | Sentry-compatible storage backends, multi-node clustering, and unbounded local history are not provided.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Native console and interoperability

The [private operator routes](../specification.md#investigating-a-matching-event)
add scoped search, matching occurrence history and project counts to the
SentryBox console. The five-route compatibility facade, tested MCP tools
and supported SDK transports keep their existing scope. Browser archives
and saved views never change Sentry-shaped responses.

The [local walkthrough](../../README.md#investigate-a-failing-webhook)
uses a fixed clock and synthetic records. Its service change within a
single issue demonstrates how a filter changes the selected event. The
[server fingerprint](../specification.md#6-grouping-and-issue-lifecycle)
includes service. Use server ingest tests for grouping and transport
claims. A query shown under **Matching logs** is a correlation aid.
SentryBox neither searches an external log store nor verifies a match.

## Webhook event-alert contract

The configured webhook target receives a `POST` whose UTF-8 JSON body has this
exact shape when all optional correlation fields are available:

```json
{
  "action": "triggered",
  "data": {
    "event": {
      "event_id": "<event ID>",
      "title": "<normalized event title>",
      "web_url": "<private HTTPS origin>/organizations/<organization slug>/issues/<decimal issue ID>/events/<percent-encoded event ID>/",
      "environment": "<configured ingest environment>",
      "task_id": "<normalized task correlation ID>",
      "dispatch_attempt_id": "<normalized dispatch-attempt correlation ID>",
      "trace_id": "<normalized trace correlation ID>",
      "issue": {
        "id": "<decimal issue ID>",
        "shortId": "INTEXURA-HUB-<decimal issue ID>",
        "title": "<normalized event title>",
        "permalink": "<private HTTPS origin>/organizations/<organization slug>/issues/<decimal issue ID>/",
        "status": "unresolved",
        "project": {
          "id": "<decimal project ID>",
          "slug": "<project slug>"
        }
      },
      "project": {
        "id": "<decimal project ID>",
        "slug": "<project slug>"
      }
    }
  }
}
```

The two `project` objects are identical. The issue `id` and project `id` are
JSON strings, `shortId` retains the current `INTEXURA-HUB-` prefix, and the
event and issue `title` values are identical.

`environment` is always present and comes from the authenticated project ingest
key. `task_id`, `dispatch_attempt_id`, and `trace_id` are optional; each key is
omitted when that correlation is unavailable. The body is built from the
stored normalized event. `dispatch_attempt_id` accepts the same structured
correlation sources, source precedence, camelCase/snake_case alias precedence,
redaction checks, and byte limits as the existing request, task, and trace
identifiers. It remains only in the compressed normalized payload and is not an
indexed SQLite column.

Every request carries all four headers:

| Header                   | Exact value or derivation                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `Content-Type`           | `application/json`                                                                                                             |
| `Sentry-Hook-Resource`   | `event_alert`                                                                                                                   |
| `Sentry-Hook-Signature`  | 64 lowercase hexadecimal characters: HMAC-SHA256 of the exact stored body bytes using the configured webhook secret           |
| `X-Error-Hub-Delivery`   | A lowercase UUID identifying this delivery; the same value, stored body, and stored signature are reused for automatic retries |

### Receiver authorization for automated actions

Verify the HMAC over the exact request bytes using the receiver's secret for
this destination. Bind the signature to the configured SentryBox origin,
organization, allowed project ID and slug, and environment. Check both project
objects agree. SentryBox derives the project from its ingest-key binding and
stored issue, and the environment from that key. Use locally configured
repository, tenant, destination and permitted actions for this integration.

An SDK sender can supply `task_id`, `dispatch_attempt_id`, `trace_id`, titles
and event content. A valid signature preserves those claims during delivery.
Before using a correlation to create, retry or attach work, look up the task in
the receiver's own state. Verify the task belongs to the permitted tenant,
repository, project and environment and the attempt belongs to this task and
is eligible for the proposed action. Use trace IDs only to find evidence.
If a claimed task or attempt is unknown, stale or unrelated, acknowledge and
record the decision with zero new tasks, retries, reservations or external
side effects. Never fall back to creating an uncorrelated task for such an
alert. For alerts without correlations, enable fresh issue work only under a
separate explicit receiver policy for that project and environment.

Reserve an idempotency key based on signed event identity and the receiver's
authorized action. The delivery UUID header is outside the signed body and a
redrive can use a new UUID. Persist the reservation and budget charge atomically
with the work item or a transactional outbox. Check duplicates before charging.
The receiver owns the per-project action rate, maximum concurrent work, spend
budget, reset period and handling for exhausted limits. A retry of an accepted
event results in the same work item. Exhausted limits create zero new work.

The [synthetic contract tests](../../apps/server/test/receiver-contract.test.ts)
send real SentryBox body bytes and signatures to an in-memory receiver with two
project assignments and one unit of budget. The integration owner must repeat
the observations against its own task store, dispatcher and queue before
enabling automated actions. See the [acceptance procedure](../examples/intexuraos-home-dev/runbooks/automation-acceptance.md#verify-receiver-authorization).

## Upgrade rule

Changing either SDK evidence fixture/version, the external MCP package version,
an Envelope capability, a facade route, or a fidelity statement changes this
compatibility contract. The change requires focused compatibility evidence
before the matrix can be widened. DSN-only migration may be claimed only after
the relevant SDK's default transport is executed against SentryBox in a
repeatable test.

## Protocol references

- [Sentry transport authentication and DSN](https://develop.sentry.dev/sdk/foundations/transport/authentication/)
- [Sentry Envelope format](https://develop.sentry.dev/sdk/foundations/envelopes/)
- [Sentry Envelope item types](https://develop.sentry.dev/sdk/foundations/envelopes/envelope-items/)
- [Sentry transport responses](https://develop.sentry.dev/sdk/foundations/transport/)
- [Sentry JavaScript SDK 8.55.0](https://github.com/getsentry/sentry-javascript/tree/8.55.0)
- [Sentry JavaScript SDK 10.69.0](https://github.com/getsentry/sentry-javascript/tree/10.69.0)
- [External Sentry MCP server](https://github.com/getsentry/sentry-mcp)


The private SentryBox-native `/api/projects` catalogue and optional
project creation endpoint are not Hosted Sentry project management APIs.
A freshly provisioned backend DSN follows the same tested Envelope routing
and explicit environment rules above; creation adds no new SDK surface.
