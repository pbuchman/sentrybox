# ![Purple cube](docs/images/sentrybox-mark.svg) SentryBox

SentryBox is a self-hosted error tracker. It accepts error events from Sentry
SDKs, redacts them and groups repeated failures by project and environment
in SQLite. In the operator console you can inspect stack frames, compare
releases and resolve an issue. A later occurrence reopens it.

SentryBox does not collect traces, replays or attachments, process source maps
or provide the full Sentry API. See [SDK and protocol compatibility](docs/reference/sentry-compatibility.md).

## Try the console locally

Use Node.js 22.23.2 from `.node-version` and pnpm 10.29.3 via Corepack.
From the repository root, run

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev:web:fixtures
```

Open the URL Vite prints. Select **IntexuraOS**, open issue **#41** and
inspect the exception and its application frames. The demo uses synthetic
records in the browser. It needs no server, database or credentials.
Reload to reset issue changes. Stop Vite with Ctrl+C.

## Connect your application

Follow the [standalone setup](docs/examples/standalone/README.md) on Linux
amd64 with Docker Compose. It creates a private loopback console, HTTPS
ingest, a persistent volume and a `checkout` project. Configure the sample
Node client with the generated DSN and `environment: "staging"`. Send the
example exception and keep the event ID printed by the SDK.

Keep the standalone console, API and downloads private. Back up SQLite before upgrades.
[Schema 11 deletes issues spanning multiple environments](docs/specification.md#6-grouping-and-issue-lifecycle).
Review the migration and retention limits before using live data.

## Find an event by ID

1. Open **Issues** in the operator console. Select the sending project and
   environment, then narrow the list by the error message.
2. Open the issue and check **History** for the full SDK event ID. The issue
   number identifies the group. Each occurrence has its own ID.
3. For an exact lookup within an issue, use the private
   `GET /api/issues/{issueId}/events/by-id?eventId={eventId}` route. Match
   `eventId` and the environment before downloading the record. The
   [standalone example](docs/examples/standalone/README.md#find-the-exact-occurrence-and-download-it)
   shows the commands.

## Send an issue to an agent

Select one enabled project on the web or in Android Preview. Open an
unresolved issue, pick an occurrence and choose **Send to agent**. Add
instructions if needed. From the list the action uses the latest matching
occurrence for each selected group. The web console also supports bulk sends.

Open **Agent queue** on either device to check progress, retry a blocked
request or remove a task from its issue. Each regression needs a fresh
decision. The [SentryBox skill](skills/sentrybox-events/SKILL.md#agent-queue)
can fetch these decisions with `queue` for one repository or read all enabled
projects with `queue --all-projects`. Scheduling, fixing and deploying are
separate steps. See [queue behavior and retention](docs/specification.md#agent-queue).

On a [configured installation](docs/operations.md#companion-components-and-automation),
the owner can [notify Django by email](docs/product.md#notify-django-by-email)
about a specific assignment. This requires separate Gmail consent, a preview
and confirmation. The standalone trial and older clients use the queue alone.

## Development

Start with the [contributor guide](CONTRIBUTING.md) and [project map](docs/README.md).
After installing dependencies, run the local checks. The application tests use
native SQLite and local listeners. They need no Docker or browser installation.

```bash
pnpm docs:check
pnpm test:docs
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
node --test scripts/updates/*.test.mjs
python3 -B -m unittest discover -s test/skills
```

## Documentation

- [Documentation index](docs/README.md) and [product specification](docs/specification.md)
- [Release and operations guide](docs/operations.md) · [Android Preview](docs/android.md)
- [Contributor guide](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md) · [License](LICENSE)
