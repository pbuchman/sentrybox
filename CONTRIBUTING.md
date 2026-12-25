# Contributing to SentryBox

Use the Node version in `.node-version`, enable Corepack and install dependencies from the repository root.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

Choose checks from the [testing guide](docs/testing.md). For an operator UI
session with synthetic records run `pnpm dev:web:fixtures` and open the URL
displayed by Vite.

Follow the [development workflow](docs/development.md) and
[local checks](README.md#development). Update the affected English guides
alongside the change. Explain the observable effect, verification,
compatibility, migration impact and any [documentation exclusions](docs/development.md#documentation-impact)
in the PR. Report sensitive findings through the [security policy](SECURITY.md).

For read-only development with an authorized private API, keep a dedicated
`dev` token in a file and the exact approved HTTPS origin on one line in a
sibling file named `origin`. Use owner-only files (0600) outside the checkout
in a directory with mode 0700. Set `SENTRYBOX_DEV_TOKEN_FILE` to the absolute
token path and `SENTRYBOX_DEV_API_TARGET` to that origin. Run `pnpm dev:web`
and restart Vite after rotation. Use fixtures for writes.

## Pull request checks

[CI / quality](.github/workflows/ci.yml) runs on pull requests. It checks
documentation and PR impact, formatting, lint, types, the application build, tests, production dependency
licenses, pnpm advisories and committed secrets. It also runs
[design, accessibility and visual checks](docs/testing.md#verify-the-user-experience)
against synthetic client journeys and sign-in states in Chromium. The dependency audit covers
the workspace packages. It does not assess the operating system in the image.

[Dependabot merges](.github/workflows/dependabot-merge.yml) require a successful
check on an up-to-date branch. Signed patch and minor updates and Docker
digest-only changes can qualify. Each major update in a group requires a
matching open Dependabot alert for the PR, package and ecosystem. Docker majors,
human edits, conflicts and unclassified changes require manual review.

A push to `main` triggers [Release SentryBox Image](.github/workflows/release-image.yml).
Review [deployment and rollback](docs/examples/intexuraos-home-dev/runbooks/protected-control.md)
before merging changes to packaging, migrations or deployment scripts.
