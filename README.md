# ![Purple cube](docs/images/sentrybox-mark.svg) SentryBox

SentryBox is a self-hosted error tracker for applications that use Sentry SDKs.
It groups repeated exceptions into issues and stores redacted events in SQLite.
The private console shows the release that reported the error, stack frames
and request ID when the application supplies them.

[Run the local demo](#try-the-local-demo) · [Install](#run-it-with-your-own-application) · [SDK support](docs/reference/sentry-compatibility.md) · [How it works](#how-it-works)

## Investigate a failing webhook

A production webhook failed in the **synthetic IntexuraOS demo**. Two
open issues show the same `TypeError`. Look at the service and function
below each title to decide where to start.

![The first two open issues have identical TypeError titles. Their service names and functions distinguish the webhook from invoice processing.](docs/images/fixture-queue.png)

Follow **`intexuraos#41`** in `whatsapp-service` (143 events).
**`intexuraos#45`** points to `settleInvoice` in `checkout-worker` (21 events).

### Find the failing call

Open **`#41`**. Release `2026.07.30-a` reported the latest event,
`fixture-41-0`, in **production** at **11:56 UTC** on 30 July 2026.

![Production event fixture-41-0 with both application frames and a log query for request req-41-0.](docs/images/fixture-stack.png)

Start at `processRequest` in `src/workflows/process-request.ts:42:17`.
Its caller, `handleWebhook` in `src/routes/webhook.ts:119:9`, is where to
check what the webhook passed in. The stack alone cannot explain why
the value was undefined.

Under **Matching logs**, choose **Copy query**. For this event the console
builds a LogQL query using the request ID.

```logql
{environment="production",service="whatsapp-service"} |= "req-41-0"
```

With a compatible log store, run the query over **11:54–11:58 UTC**.
SentryBox does not fetch logs. The demo has no log store.

### Check the scope before you act

Return to **Issues**, open **Filters**, select **2026.07.29-b** under
**Release** and choose **Show issues**. Open **`#41`** again.
**48 of 143** retained events match. The latest match is `fixture-41-1`
at **11:31 UTC** in `worker-service`, release `2026.07.29-b`.

Choose **All events** and then **Latest** to compare the event
from 25 minutes later. The console flags it as **Outside the current
filters**. Treat the release and service as clues when
investigating a possible regression.

![The release filter still has 48 matches. The selected production event falls outside it, and Resolve would affect all 143 events.](docs/images/fixture-comparison.png)

Leave the issue open while you investigate production. **Resolve** changes
the whole issue, including the 95 events outside the release filter.
Choose **Return to matches** to go back to the matching event.

Compare the two downloads with the release filter still active.

- **Download occurrence** next to the selected event gives you
  `event-fixture-41-1.json`, a single matching record.
- **More issue actions → Download issue** gives you `issue-41.ndjson.gz`.
  It contains all 143 retained events, including the production failure.
  On a server, use the [filtered export API](docs/specification.md#investigating-a-matching-event)
  for a subset.

The demo deliberately varies the service within one issue to make the
selection change visible. On a server the [grouping fingerprint](docs/specification.md#6-grouping-and-issue-lifecycle)
includes the service. Releases can vary within an issue. Each environment has its own issues.

<details>
<summary>Full desktop views in light and dark mode</summary>

![Open issues with the same TypeError on #41 in whatsapp-service and #45 in checkout-worker, with separate activity charts and event counts.](docs/images/fixture-issues.png)

_Light · [Issue list at 1440 × 900](docs/images/fixture-issues.png)_

![Production event fixture-41-0 showing processRequest above handleWebhook, with the release, request query and breadcrumbs.](docs/images/fixture-occurrence.png)

_Light · [Production at 1440 × 900](docs/images/fixture-occurrence.png)_

![Dark view of release 2026.07.29-b with 48 of 143 matches, the selected event fixture-41-1 and a query for req-41-1.](docs/images/fixture-dark.png)

_Dark · [Release filter at 1440 × 900](docs/images/fixture-dark.png)_

</details>

<details>
<summary>Phone view after Jump to stack</summary>

Tap **Jump to stack** to see the selected event and both application frames together.

![Phone view of fixture-41-1 in worker-service with the selected release and both application frames.](docs/images/fixture-mobile.png)

_Light · [Phone at 390 × 844](docs/images/fixture-mobile.png)_

</details>

## Open the operator console

On a Google-enabled installation, choose **Sign in with Google** and use your
organization's Workspace account. A link to an issue opens that issue after
sign-in. On a first visit with active projects, **Issues** opens the **Open**
queue across **All projects**. Select a single active project to make changes.
Hiding an issue on this browser leaves it open for other operators.

Open the account menu to check the signed-in address, change appearance,
find keyboard shortcuts or log out of this session. To end every SentryBox
session for the same account, open **Settings → Sessions** and confirm
**Log out everywhere**. This includes the current browser.

## Try the local demo

From the repository root, use Node.js `22.23.2` from `.node-version` and
pnpm `10.29.3` via Corepack.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev:web:fixtures
```

Open [the local console](http://127.0.0.1:4173/) in a fresh browser profile
and choose **IntexuraOS**. Start in **Open** with **All retained events**.
The clock stays at 12:00 UTC on 30 July 2026. Use **Appearance** to switch
between **Light** and **Dark**. Follow [the webhook investigation](#investigate-a-failing-webhook)
above. Expand the desktop and phone views for full screenshots.

The demo runs on synthetic data in the browser without an API, database or
SDK credentials. Reload to reset issue changes. **Appearance** →
**Clear local preferences** removes saved views, archive markers and preferences for
the current data source. Stop the development server with Ctrl+C.

## Run it with your own application

Follow the [standalone installation and first error](docs/examples/standalone/README.md)
on a Linux amd64 host with Docker Compose. For a [tagged preview](https://github.com/pbuchman/sentrybox/releases),
use the source and image manifest from the same tag. To run the console
shown here, build this checkout locally. The starter creates a backend
project with a staging key, HTTPS intake, a loopback console and a persistent
SQLite volume.

Send the sample exception, match its SDK event ID in the console and check
the redacted JSON download. Restart the server and look up the same event to
verify persistence. To add a backend project on an enabled installation,
choose **New project** and follow the [project creation contract](docs/specification.md#runtime-project-creation).

### What you operate

- **Access.** Expose only the write-only Envelope intake to clients. Restrict
  the console, private API and downloads to trusted operators. Provide HTTPS
  and network or identity controls. Everyone with console access shares its
  permissions.
- **Storage.** Budget for a writable SQLite volume, backups and restore tests.
  Events age out after 30 days from receipt. Storage pressure can evict them
  sooner or pause intake. Monitor disk usage and [retention thresholds](docs/specification.md#8-storage-and-retention).
- **Evidence.** Protect downloaded files and backups separately. Redacted
  events can still contain application details and correlation IDs.
- **Browser state.** With Google sign-in, appearance, sidebar expansion and the
  last project selection follow your account. Other modes keep these settings
  in the browser. Saved views and **Archive here** belong to
  the current browser profile and data source. Archiving hides an issue from
  **Open** locally. Events and notifications continue. Search text is visible
  in the URL and requires explicit opt-in when saving a view.

### SDK support and limits

The standalone suite sends exceptions over HTTPS with the default transports of
`@sentry/node@8.55.0`, `@sentry/node@10.69.0` and `@sentry/react@8.55.0` in
Chromium. The Node clients trust the starter's local CA. The browser test
accepts the test certificate and checks allowed and denied origins.

SentryBox supports a bounded subset of Sentry error events. It keeps a
redacted diagnostic record. Tracing, replay, attachments, symbolication and
source-map processing are outside its scope. See the [compatibility matrix](docs/reference/sentry-compatibility.md)
for event fidelity, the two tested reads through an external MCP server
and protocol tests.

## Upgrading to schema 11

Back up SQLite before starting the new version. **The upgrade deletes any
issue spanning multiple retained environments**, including all its events
and webhook history. Single-environment issues keep their IDs and status.
See [migration details](docs/specification.md#6-grouping-and-issue-lifecycle).

## Upgrading from schema 11 to 12

Keep a verified pre-upgrade checkpoint and its matching application image.
Schema 12 records whether a project has received an event. Existing projects
without retained events start with unknown history. The first accepted event
establishes receipt even if retention later removes it. No issue history is
deleted by migration 12. A schema 11 runtime rejects a schema 12 database.
Account for writes since the checkpoint before considering a restore.

## How it works

The server validates and redacts incoming events before grouping them.
Each project groups failures separately for each environment. The first
occurrence opens an issue. If the same failure returns after
resolution, the next occurrence reopens it.

With webhooks enabled, a new issue or regression queues one notification
for delivery. Repeated errors in an open issue update its counts without
sending another alert.
The server writes the [issue and its notification](apps/server/src/storage/issue-repository.ts)
in one SQLite transaction. If building the notification fails, the
[rollback test](apps/server/src/storage/issue-repository.test.ts) checks
that no partial issue, event, facet or notification remains.

The dispatcher sends the signed notification after commit. If the receiver
returns HTTP 503, the event and issue remain available in the console.
The dispatcher [retries transient delivery failures](docs/specification.md#7-automation-delivery)
for up to seven days. Operators can inspect failed deliveries and explicitly
retry eligible deliveries after correcting the problem. The
[receiver](docs/reference/sentry-compatibility.md#webhook-event-alert-contract)
decides what to do with the alert.

In the reference deployment, a [runtime rollback](docs/examples/intexuraos-home-dev/runbooks/backup-and-recovery.md#pre-deployment-snapshot)
retains the live database. The procedure stops if compatibility with the live
schema cannot be verified. [Upgrade tests](apps/server/src/storage/migration-upgrade.test.ts)
check that migrations preserve existing records.

## Documentation

- [Documentation index](docs/README.md) and [product contract](docs/specification.md)
- [Reference deployment and runbooks](docs/examples/intexuraos-home-dev/README.md), including [adding an application](docs/examples/intexuraos-home-dev/runbooks/onboard-application.md)
- [Contributor guide](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md) · [License](LICENSE)

## Development

Use the [demo toolchain](#try-the-local-demo) above. After installing
dependencies, run the local checks from the repository root.

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:integration
```

To verify the walkthrough, install Chromium with
`pnpm --filter @sentrybox/web exec playwright install chromium`. Start
`pnpm dev:web:fixtures` and run `SENTRYBOX_VERIFY_DEMO=1 pnpm test:docs`
in a second terminal. Stop the demo before running the full browser suite.

For authorized read-only development against a private API, put the dedicated
development token in a file and the exact approved HTTPS origin (scheme, host and
port if nondefault) on a single line in a sibling file named `origin`. Keep both
files outside the checkout, owned by your account with mode `0600` in a directory
with mode `0700`. Set `SENTRYBOX_DEV_TOKEN_FILE` in your shell to the absolute path
of the token file and `SENTRYBOX_DEV_API_TARGET` to the pinned origin. Run
`pnpm dev:web` and open `http://127.0.0.1:4173`. Restart Vite to pick up a rotated
token. Use the synthetic demo for write actions.

Pull-request CI builds the Linux amd64 image and scans its operating system
and application packages for fixable HIGH and CRITICAL findings. The builder
and final image inherit the same pinned Debian updates. If a pin is
superseded, [refresh it and verify the image scan](docs/reference/image-builds.md)
before merging.
