# SentryBox

SentryBox groups application errors from multiple projects and gives operators a
private place to investigate them. It accepts a tested subset of Sentry SDK error
events, redacts the diagnostics and stores them in SQLite on a host you operate.

## Investigate a failing webhook

In the synthetic IntexuraOS project, 143 events share the same TypeError.
Open the first issue to find which deployment failed and where the request stopped.

![The fixture issue list groups 143 TypeError events into a single issue alongside three other issues.](docs/images/fixture-issues.png)

The selected occurrence is from `whatsapp-service` in production, release
`2026.07.30-a`. The application frame points to `handleWebhook` at
`src/routes/webhook.ts:119:9`. Open **View LogQL query** under **Matching logs**
to copy the request-specific search for your external log store.

![The selected fixture occurrence shows its release, environment, two application stack frames and a request-ID log query.](docs/images/fixture-occurrence.png)

Try the same investigation locally with Node.js 22 and Corepack:

```bash
git clone https://github.com/pbuchman/sentrybox.git
cd sentrybox
corepack enable
pnpm install --frozen-lockfile
pnpm dev:web:fixtures
```

Open [the local fixture](http://127.0.0.1:4173/), select **IntexuraOS**, then open
**TypeError: Cannot read properties of undefined**. You can filter by release,
download a redacted occurrence or resolve an issue. All records and downloads in
this demo are synthetic and stay in your browser.

## Where it fits

| You need to…                                            | What SentryBox provides                                                           | What you operate or supply                                                                           |
| ------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Group repeated errors across several projects           | Project-scoped issues, occurrence history, status and filters                     | One writable SQLite database on a persistent volume                                                  |
| Keep diagnostics on your infrastructure                 | A public write-only intake and private UI, JSON and compressed issue exports      | HTTPS, private operator access, disk capacity and retention settings                                 |
| Investigate a release or request ID                     | Release and environment filters, application frames and a query for matching logs | An external log store. Source-map processing and distributed tracing are outside the supported scope |
| Notify another system when an issue starts or regresses | A transactional delivery queue and signed notifications                           | A receiver that authorizes its own actions. Linear and Code Agent are one reference integration      |
| Share an operator console                               | A private listener behind your access controls                                    | Network or upstream identity controls. The console has no per-user accounts                          |

The standalone suite sends exceptions over HTTPS with the default transports of
`@sentry/node@8.55.0`, `@sentry/node@10.69.0` and `@sentry/react@8.55.0` in
Chromium. The Node clients trust the starter's local CA. The browser suite
accepts the test certificate and verifies allowed and denied origins. A captured
Envelope and controlled transport also cover the ingest protocol.
[Client and protocol compatibility](docs/reference/sentry-compatibility.md)

```mermaid
flowchart LR
  SDK["Application SDK"] --> Ingest["Public envelope intake"]
  Ingest --> Process["Validate, redact and group"]
  Process --> DB[("Local SQLite")]
  DB --> UI["Private investigation and downloads"]
  DB -->|Optional signed notification| Receiver["Configured receiver"]
  Ingest -. Optional original envelope .-> Shadow["Configured shadow destination"]
```

## Two engineering decisions

- **An issue and its notification commit together.** An admitted occurrence can
  open or regress an issue. Its notification must survive a restart along with the
  issue. Both records use one SQLite transaction, and delivery runs after commit.
  [Issue repository](apps/server/src/storage/issue-repository.ts) ·
  [Transaction regression tests](apps/server/src/storage/issue-repository.test.ts)
- **Test upgrades with existing records.** Historical issue, event and delivery
  rows have to survive a schema change. The upgrade suite starts from populated
  older schemas and verifies the rows and indexes after migration.
  [Migration runner](apps/server/src/storage/migrate.ts) ·
  [Populated upgrade tests](apps/server/src/storage/migration-upgrade.test.ts)

## Run it with your own application

Choose a tagged build from [GitHub Releases](https://github.com/pbuchman/sentrybox/releases).
Each preview identifies the Linux amd64 image by its full OCI digest. The
[container package](https://github.com/pbuchman/sentrybox/pkgs/container/sentrybox)
also lists commit-addressed images.

The Linux amd64 starter creates a backend project with one staging key, HTTPS
ingest, a loopback operator console and a persistent SQLite volume. Send a real
exception, open the returned event ID, download its redacted record and reopen
it after a restart. On an installation with project creation enabled, make a
backend project from **New project**, the private API, or the admin CLI. The
returned staging DSN works immediately without a restart, and the project
appears in the catalogue before it has any events. [Start a new standalone installation](docs/examples/standalone/README.md)
or [add an application to an existing Home Dev installation](docs/examples/intexuraos-home-dev/runbooks/onboard-application.md).

The executable retains events for up to 30 days. Storage pressure can shorten
that window and close admission. Retention thresholds are fixed in this release.
The private API supports two MCP investigations. Traces, sessions, replay,
attachments and source-map processing are outside the supported scope.
[Storage and retention](docs/specification.md#8-storage-and-retention) ·
[Compatibility matrix](docs/reference/sentry-compatibility.md)

## Reference deployment

IntexuraOS on Home Dev is the current reference deployment. It demonstrates
public Envelope ingest, private operator access, immutable container deployment,
monitoring, recovery, credentials, and the supported automation integration. It
is an example deployment rather than the definition of the product.

The repository remains the source of truth for deployment assets and operating
procedures. Start with the
[reference deployment index](docs/examples/intexuraos-home-dev/README.md) for
the current runbooks.

## Documentation

- [Documentation index](docs/README.md)
- [Product and architecture contract](docs/specification.md)
- [Normative Sentry compatibility](docs/reference/sentry-compatibility.md)
- [Contributor guide](CONTRIBUTING.md)
- [Report a security issue privately](SECURITY.md)
- [License](LICENSE)

## Development

Development requires Node.js `>=22.22.2 <23` and pnpm `10.29.3`.

Use the [fixture walkthrough](#investigate-a-failing-webhook) for frontend development.

To inspect retained data through the read-only development proxy, explicitly
set the private API origin:

```bash
SENTRYBOX_DEV_API_TARGET=https://example:8443 pnpm dev:web
```

Substitute the approved origin for your deployment. Use fixture mode to
exercise resolve, reopen, delete, and delivery retry actions.

The repository includes `.node-version` for the pinned local runtime. Run the
complete verification before publishing a change:

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:integration
```

Pull-request CI also builds the `linux/amd64` image and scans its operating-system
and application packages for fixable HIGH/CRITICAL findings, as before publication.
The pinned Node image receives narrowly scoped Debian security updates in a shared
build stage; both the builder and final image inherit those updates. No packages
are installed when the application starts. If Debian supersedes an exact package
version in `Dockerfile`, refresh the pin and verify the built image's scan before
merging. A passing dependency audit alone does not cover operating-system packages.
