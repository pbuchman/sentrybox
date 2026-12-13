# ![Purple cube](docs/images/sentrybox-mark.svg) SentryBox

SentryBox groups repeated errors from Sentry SDKs into issues and keeps redacted
evidence in SQLite on your infrastructure. Open an issue in the private console
to see which release failed and where to start reading the code.

[Try the demo](#try-the-local-demo) · [Install](#run-it-with-your-own-application) · [SDK support](docs/reference/sentry-compatibility.md)

## Investigate a failing webhook

Two services in the synthetic **IntexuraOS** project report the same
`TypeError: Cannot read properties of undefined`. For the webhook,
follow **`intexuraos#41`** in `whatsapp-service`, with 143 events.
**`intexuraos#45`** has 21 events in `checkout-worker` and points to
`settleInvoice`.

![Open issues with identical TypeErrors on #41 in whatsapp-service and #45 in checkout-worker, with separate activity charts and event counts.](docs/images/fixture-issues.png)

_Light · [Full queue at 1440 × 900](docs/images/fixture-issues.png). Read the service and function below each title._

### Find the failing call

Open the title for **`#41`**. The selected event, `fixture-41-0`, occurred on
30 July 2026 at **11:56 UTC** in **production**, release **`2026.07.30-a`**.
Start with `processRequest` at `src/workflows/process-request.ts:42:17`.
The next application frame leads back to `handleWebhook` at
`src/routes/webhook.ts:119:9`.

![Production event fixture-41-0 showing processRequest above handleWebhook, with the release, time and matching request query alongside.](docs/images/fixture-occurrence.png)

_Light · [Full detail at 1440 × 900](docs/images/fixture-occurrence.png). The frames and query belong to the selected event._

The stack identifies where to inspect the request. To look for related
log lines, choose **Copy query** under **Matching logs**. It copies the
following LogQL expression for `fixture-41-0`.

```logql
{environment="production",service="whatsapp-service"} |= "req-41-0"
```

SentryBox prepares the search. Run it yourself in a compatible log store
over the displayed **11:54–11:58 UTC** window. The demo reads no logs.

### Compare staging with production

Choose **Issues** to return to the list. Open **Filters**, select **staging**
under **Environment** and choose **Show issues**. Open **`#41`** again.
**48 of 143** retained events match. The latest match is `fixture-41-1` at
**11:31 UTC**, release **`2026.07.29-b`**, in `worker-service`.

![Dark detail for staging showing 48 of 143 matches, event fixture-41-1 and a warning that 95 events fall outside the filters.](docs/images/fixture-dark.png)

_Dark · [Staging at 1440 × 900](docs/images/fixture-dark.png). Resolve affects all 143 events, including 95 outside the filter._

Choose **All events** and then **Latest** to compare the later production
event. It is marked **Outside the current filters**. **Return to matches**
brings back the staging event. On a phone, tap **Jump to stack** to keep
both file locations in view.

![Phone view of fixture-41-1 in worker-service with the selected release and both application frames after Jump to stack.](docs/images/fixture-mobile.png)

_Light · [Phone at 390 × 844](docs/images/fixture-mobile.png). Jump to stack keeps the event above both frames._

The browser demo deliberately varies the service within `#41` to make a
change of occurrence easy to spot. On a real server, issues belong to one
project and the [grouping fingerprint](docs/specification.md#6-grouping-and-issue-lifecycle)
includes the service. Releases and environments can vary within an issue.

## Try the local demo

From the repository root, use Node.js `22.23.2` from `.node-version` and
pnpm `10.29.3` via Corepack.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev:web:fixtures
```

Open [the local console](http://127.0.0.1:4173/) in a fresh browser profile
and choose **IntexuraOS**. Start in **Open** with **All retained**.
The clock stays at 12:00 UTC on 30 July 2026. Use **Appearance** to switch
between **Light** and **Dark**. Follow [the webhook investigation](#investigate-a-failing-webhook)
above. Each caption links to the full-size image.

The demo runs on synthetic data in the browser without an API, database or
SDK credentials. Reload to reset issue changes. **Appearance** →
**Clear local preferences** removes saved views, archive markers and preferences for
the current data source. Stop the development server with Ctrl+C.

## Run it with your own application

Follow the [standalone installation and first error](docs/examples/standalone/README.md)
on a Linux amd64 host with Docker Compose. Use the image for your checked-out
release or build the same revision locally. The starter creates a backend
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
- **Evidence.** Download the selected occurrence as redacted JSON or the
  whole issue as compressed NDJSON. A staging filter leaves the whole-issue
  download intact. Use the private filtered export for a subset. Protect
  downloaded files and backups separately.
- **Browser state.** Saved views, appearance and **Archive here** belong to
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
for event fidelity, the two supported MCP investigations and protocol tests.

## How it works

The intake validates and redacts events before grouping them. When an issue
opens or regresses, the [issue and its notification](apps/server/src/storage/issue-repository.ts)
commit in one SQLite transaction. An optional receiver gets signed notifications
after commit. The receiver controls what actions to authorize.
[Transaction tests](apps/server/src/storage/issue-repository.test.ts) and
[populated upgrade tests](apps/server/src/storage/migration-upgrade.test.ts)
verify transaction rollback and preservation of existing records.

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

For authorized read-only development against a private API, set
`SENTRYBOX_DEV_API_TARGET` to the approved origin and run `pnpm dev:web`.
Use the synthetic demo for write actions.

Pull-request CI builds the Linux amd64 image and scans its operating system
and application packages for fixable HIGH and CRITICAL findings. The builder
and final image inherit the same pinned Debian updates. If a pin is
superseded, [refresh it and verify the image scan](docs/reference/image-builds.md)
before merging.
