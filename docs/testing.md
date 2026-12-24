# Choosing verification evidence

[Project map](README.md) · [Development](development.md) · [Full local checks](../README.md#development)

Start with a failing example for a defect. Keep its regression test close to
the behavior, then test the boundaries it crosses. Use synthetic records,
temporary SQLite databases and loopback listeners. Ordinary tests need no
container, browser installation or deployed preview. See [why the workflow
changed](decisions.md#d12--keep-routine-verification-lightweight).

## Select checks

Run commands from the repository root after [setup](../CONTRIBUTING.md).
Use every relevant row for a cross-component change.

| Area | Command | Evidence |
| --- | --- | --- |
| Protocol | `pnpm --filter @sentrybox/protocol test` | Envelope boundaries, normalization and redaction |
| Domain | `pnpm --filter @sentrybox/domain test` | Fingerprint and lifecycle invariants |
| Server | `pnpm --filter @sentrybox/server test` | HTTP, auth, SQLite, migrations, retention and delivery |
| Web and shared UI | `pnpm --filter @sentrybox/web test` | Component behavior, API clients, shared preferences and mobile scenarios |
| Administrative tools | `pnpm run test:admin` | Provisioning, permissions and safe output |
| Events skill | `python3 -B -m unittest discover -s test/skills` | Repository mappings, evidence, claims and resolution |
| Preview catalog | `node --test scripts/updates/*.test.mjs` | Publication and artifact validation |
| Native client | [Android build and device checks](android.md) | Debug build, native tests, lint and device behavior |
| Documentation | `pnpm docs:check` and `pnpm test:docs` | Structure, links and checker behavior |

`pnpm test` covers the workspace tests and administration scripts. Run skill,
catalog and documentation checks separately. If the
[administration permission test](../scripts/admin/create-runtime-project.test.mjs)
unexpectedly accepts its synthetic shared directory, check `umask`. A mask
of `077` turns its requested `0755` into `0700`. Reproduce the intended
fixture with `(umask 022; pnpm run test:admin)` in a subshell. Keep the
normal mask and real credential permissions intact.

## Regression scenarios

- **An Envelope parses but an event is missing.** Capture the SDK response
  with a synthetic [supported Envelope](reference/sentry-compatibility.md).
  Trace [parsing](../packages/protocol/src/envelope.test.ts),
  [normalization](../packages/protocol/src/normalize.test.ts) and
  [redaction](../packages/protocol/src/redact.test.ts) before inspecting
  [admission](../apps/server/src/ingest/route.test.ts). Assert the stored
  projection omits sensitive content. Test a mismatched environment, a
  duplicate event ID and a failing item in a multi-event write. Check for
  partial counts or outbox rows.
- **Two errors group unexpectedly.** Compare [fingerprints](../packages/domain/src/fingerprint.test.ts)
  for matching frames across releases, distinct verified environments
  and explicit SDK fingerprints. Check [lifecycle](../packages/domain/src/lifecycle.test.ts)
  and [storage](../apps/server/src/storage/issue-repository.test.ts) together.
  A repeat stays quiet. Resolve then ingest a new occurrence and expect
  one regression transition. Check manual reopen separately.
- **Persistence or retention changes.** Exercise [populated upgrades](../apps/server/src/storage/migration-upgrade.test.ts)
  across affected schema versions and compare [retained aggregates](../apps/server/src/retention/aggregate-equivalence.test.ts)
  with incremental writes. Review data loss and rollback conditions in
  [operations](operations.md). A fresh database misses migration defects.
- **A view disappears between devices.** Verify account, session and library
  availability first. Compare two clients in the [server library test](../apps/server/src/auth/operator-library.test.ts)
  and [web library tests](../apps/web/src/api/use-library.test.tsx).
  Save a view and favorite a project on one device, reload on the other,
  then switch scope on only one. Compare [local preferences](../apps/web/src/preferences.test.ts)
  and [archive markers](../apps/web/src/local-archive.test.ts) separately.
  Exercise account changes and failed saves.
- **An assignment changes.** Follow the chosen occurrence through the
  [server](../apps/server/src/api/agent-queue.test.ts), [web console](../apps/web/src/components/agent-queue.test.tsx),
  [mobile shell](../apps/web/src/mobile/shell.test.tsx),
  [Android routes](../apps/mobile/android/app/src/test/java/com/sentrybox/mobile/AgentRoutesTest.kt)
  and [skill](../test/skills/test_sentrybox_queue.py). Check global discovery
  of an unmapped project, refusal to write, expired evidence, competing
  claims, stale revisions and cancellation. Completing a task leaves the
  issue open. Verify the [contract](specification.md#agent-queue) for each transition.

## Verify the user experience

Run `pnpm dev:web:fixtures` for the [synthetic demo](../README.md#try-the-console-locally).
Inspect the rendered flow at the affected viewport. Try a long title,
keyboard navigation, the selected occurrence and the return path. Use
targeted screenshots or measurements for visual claims. Report any state the
fixture cannot represent. Use the [read-only development setup](../CONTRIBUTING.md)
only with authorized access. Keep writes on fixtures.

For Android UI changes, exercise the affected journey on an emulator and
record its API level and observed result. A real notification claim needs
delivery to a physical device and a tap opening the intended issue.
Provider acceptance alone leaves that check open. For an update, distinguish
a visible offer from a completed installation. Follow the [Android guide](android.md)
for release evidence. Report unavailable hardware or permissions explicitly.
