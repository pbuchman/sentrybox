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
