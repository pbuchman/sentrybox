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
updates and unrelated edits require manual review.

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
manual resolution. The merge API pins the head, not the base: requiring the
`quality` check with an up-to-date branch in repository rules additionally guards
against a simultaneous unrelated push to main. No repository rules are changed
by this workflow.

Run `node --test test/ci/dependabot-merge.test.mjs` locally. After activation,
check the workflow log and the resulting `CI` and `Release SentryBox Image` runs
on the merge SHA. An ordinary major must stay open.
