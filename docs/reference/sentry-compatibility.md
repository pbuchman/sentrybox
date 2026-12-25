# Sentry compatibility

SentryBox accepts a subset of Sentry error reporting. Before switching a
client, verify the exact SDK version, environment, event ID and stored fields
on your own installation.

## Compatibility matrix

| Evidence | What it covers |
| --- | --- |
| [Protocol samples](../../packages/protocol/src/envelope.test.ts) | The parser reads saved Node 8.55.0 and React 8.55.0 Envelopes and mixed-item samples. |
| [Local ingest tests](../../apps/server/src/ingest/route.test.ts) | The server accepts the saved Node Envelope, returns its event ID and stores the event under the expected project. Separate requests cover authentication, CORS, limits and failure responses. |
| [Client examples](../examples/standalone/README.md#generate-a-dsn-and-send-an-error) | The standalone guide uses `@sentry/node@10.69.0`. The [Python example](../examples/standalone/send-error.py) sends an Envelope with the standard library. The [browser checks](../testing.md#verify-the-user-experience) exercise the operator UI with synthetic data. Live SDK transport remains a separate integration check. |
| [Private API tests](../../apps/server/src/sentry-api/compatibility.test.ts) | Local requests exercise the five read routes and worker project isolation. SentryBox neither ships nor tests an external MCP server. |

### Envelope and response

Use the [project DSN](../specification.md#4-ingest-contract) with query-string
or `X-Sentry-Auth` credentials. Only the matching project, key and environment
can submit events. Browser origins must match the key's allowlist exactly.

- `POST /api/{projectId}/envelope/` accepts identity or gzip bodies with
  newline- or length-framed items, with or without `Content-Type`. The
  decompressed limit is 1 MiB. A valid CORS preflight returns `204`.
- Only `event` items can be stored. Admitted levels are `warning`/`warn`,
  `error` and `fatal`. An event with a nonempty exception and no level
  defaults to `error`. Other levels and level-less events without exceptions
  are acknowledged and discarded.
- Unsupported non-binary items such as transactions, spans, sessions,
  profiles, replay and feedback are discarded. Attachments and items marked
  `application/octet-stream` are rejected. There is no legacy `/store/`,
  minidump or security-report endpoint.
- A successful request returns `200` with the Envelope event ID, falling
  back to the first event item ID. With neither ID, an unsupported-only
  Envelope returns `{"id":""}`. Acknowledgement alone does not prove storage.
- Malformed framing, duplicate header fields, invalid JSON, mismatched IDs
  or invalid credentials return `400`. Oversized requests return `413`,
  throttled requests `429`, unavailable storage `503` and unexpected failures
  `500`. Respect `Retry-After` on retryable responses.

### Event fidelity

The [redacted record](../specification.md#5-normalization-and-privacy)
retains the first meaningful exception and bounded frames. Later exceptions
leave a count and an `exception_chain` truncation reason. Only string
timestamps are preserved as occurrence times. Numeric timestamps fall back
to receipt time. The server sanitizes `contexts.request` and drops top-level
`request`. The service facet comes from `server_name`. A `tags.service` value
can affect grouping but remains a tag. SentryBox does not symbolicate frames,
process source maps or reproduce Sentry grouping.

### Private read API

The compatibility facade exposes these trailing-slash GET routes to authorized
clients within their organization and project scope.

```text
/api/0/projects/{org}/{projectSlugOrId}/
/api/0/organizations/{org}/issues/{issueId}/
/api/0/organizations/{org}/issues/{issueId}/events/
/api/0/organizations/{org}/issues/{issueId}/events/latest/
/api/0/organizations/{org}/issues/{issueId}/events/{eventId}/
```

The facade returns a structured `404` for unsupported routes and
out-of-project resources. Authentication and client scopes can deny a
request before it reaches the facade. The [operator API](../specification.md#investigating-a-matching-event)
and [project catalogue](../specification.md#runtime-project-creation) are
native SentryBox interfaces.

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
enabling automated actions.

## Protocol references

- [Sentry transport authentication and DSN](https://develop.sentry.dev/sdk/foundations/transport/authentication/)
- [Sentry Envelope format](https://develop.sentry.dev/sdk/foundations/envelopes/)
- [Sentry Envelope item types](https://develop.sentry.dev/sdk/foundations/envelopes/envelope-items/)
- [Sentry transport responses](https://develop.sentry.dev/sdk/foundations/transport/)
- [Sentry JavaScript SDK 8.55.0](https://github.com/getsentry/sentry-javascript/tree/8.55.0)
- [Sentry JavaScript SDK 10.69.0](https://github.com/getsentry/sentry-javascript/tree/10.69.0)
