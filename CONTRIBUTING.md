# Contributing to SentryBox

Use the Node version in `.node-version`, enable Corepack and install dependencies from the repository root.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

Choose a check for the behavior you changed.

| Change                                       | Command                                                                                                        |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Protocol parsing, normalization or redaction | `pnpm --filter @sentrybox/protocol test`                                                                       |
| Runtime, API and SDK compatibility           | `pnpm --filter @sentrybox/server test`                                                                         |
| React operator UI                            | `pnpm --filter @sentrybox/web test`                                                                            |
| Desktop and mobile browser interactions      | `pnpm --filter @sentrybox/web exec playwright install chromium` followed by `pnpm --filter @sentrybox/web e2e` |
| Documentation                                | `pnpm test:docs`                                                                                               |

The runtime tests create temporary SQLite databases and loopback listeners. For an operator UI session with synthetic records use `pnpm dev:web:fixtures` and open the URL displayed by Vite.

For a pull request, describe which observable behavior changed, how to verify it, and any compatibility or migration impact. The [development guide](README.md#development) lists the complete local checks. The [security policy](SECURITY.md) provides a private channel for sensitive reports.

## Dependabot merges

[Merge verified Dependabot updates](.github/workflows/dependabot-merge.yml)
runs from the default branch after a successful pull-request CI run. It accepts
signed Dependabot patch/minor updates and Docker digest-only changes. Each major
in a group must be linked to an open GitHub Dependabot alert for **that PR,
package and ecosystem**. Titles and labels never authorize a merge. Unclassified
updates and unrelated edits require manual review. Docker majors remain manual:
GitHub's advisory ecosystem has no Docker category to verify the exception.

Configure a dedicated GitHub App installed only on this repository. Grant
**Contents** and **Pull requests** write for normal SHA-guarded merges and branch
refreshes, **Workflows** write for Actions pins, and **Actions**, **Checks**,
**Commit statuses** and **Dependabot alerts** read. Do not grant bypass rights.
Set the Actions variable `SENTRYBOX_DEPENDABOT_CLIENT_ID` and the Actions secret
`SENTRYBOX_DEPENDABOT_PRIVATE_KEY`. Never commit the key. Without these settings
the workflow cannot write. The installation token allows a refresh to trigger
ordinary PR CI and a merge to trigger main CI and image publication; the
[default workflow token](https://docs.github.com/en/actions/concepts/security/github_token)
would suppress those runs.

The workflow never checks out PR code. Stale eligible branches request a GitHub
refresh and wait for fresh CI. Conflicts, human edits and failed checks remain for
manual resolution. Missing or ambiguous CI-to-PR links cause no action.

Before enabling, require an active ruleset on `main` with strict **Require
branches to be up to date** and `quality` from GitHub Actions (integration
`15368`). The merge API pins only the head. The workflow rechecks this rule
before writing. Verify that the App cannot bypass it: GitHub hides bypass
actors from read-only ruleset clients. Only after that verification set the
Actions variable `SENTRYBOX_DEPENDABOT_POLICY` to `strict-quality-no-bypass`.
Unset the variable before changing the rules or installation. This workflow
does not edit repository settings.

Run `node --test test/ci/dependabot-merge.test.mjs` locally. After activation,
check the workflow log and the resulting `CI` and `Release SentryBox Image` runs
on the merge SHA. Confirm that a real branch refresh is signed by GitHub as
the dedicated App and starts fresh CI before merge. An ordinary major must
stay open.
