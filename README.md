# ![SentryBox cube](docs/images/sentrybox-mark.svg) SentryBox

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

## Screenshots

These captures show the running clients with synthetic records.
See [how to reproduce the screenshots](docs/testing.md#refresh-readme-screenshots).

### Web console

Compare open issues across projects in the light theme. The demo clock is fixed.

![Seven open issues with project, environment, event count and last activity](docs/images/web-issues.png)

Open **IntexuraOS → #41** to inspect the selected event in the dark theme.

![Web issue 41 with application frames, matching logs and breadcrumbs](docs/images/web-detail.png)

### Android

From **Dashboard**, open **Issues** and select **#319**. These are full
Android 16 emulator captures from the offline QA build. The highlighted
source lines come from the fixture. Current ingestion retains frame
locations and omits source snippets.

<p>
  <img src="docs/images/android-dashboard.png" alt="Android dashboard with new and reopened counts and event trend" width="31%">
  <img src="docs/images/android-issues.png" alt="Android list of open issues and assignment actions" width="31%">
  <img src="docs/images/android-detail.png" alt="Android issue 319 in dark mode with stack frames and a selected occurrence" width="31%">
</p>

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

## Assign an issue to Dot

On a [configured installation](docs/operations.md#companion-components-and-automation),
the owner can connect Gmail and save one address under **Settings → Dot integration**.
Choose **Assign to Dot** on one open issue, check the project and issue number,
add optional instructions and choose **Yes**. The web console and Android
support this action even in **All projects**.

**Dot · Assigned** means Gmail accepted the email. The
[events skill](skills/sentrybox-events/SKILL.md#verify-a-dot-assignment)
can verify that assignment by ID and retrieve the original occurrence.
See the [owner workflow](docs/product.md#assign-an-issue-to-dot) for setup,
privacy and uncertain results.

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

For UI work, follow the [design system](docs/design-system.md) and
[screen workflow](docs/design-system/workflow.md).
Run the [UI checks](docs/testing.md#verify-the-user-experience) after the
workspace build. They use synthetic data and a separate Chromium installation.

```bash
pnpm exec playwright install --only-shell chromium
pnpm test:ui
```

## Documentation

- [Material 3 migration guide for other web and Android projects](skills/adopt-material-3/SKILL.md)
- [Documentation index](docs/README.md) and [product specification](docs/specification.md)
- [Release and operations guide](docs/operations.md) · [Android Preview](docs/android.md)
- [Contributor guide](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md) · [License](LICENSE)
