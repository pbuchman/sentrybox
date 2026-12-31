# Choosing verification evidence

[Project map](README.md) · [Development](development.md) · [Full local checks](../README.md#development)

Start with a failing example for a defect. Keep its regression test close to
the behavior, then test the boundaries it crosses. Use synthetic records,
temporary SQLite databases and loopback listeners. `pnpm test` needs no
container, browser installation or deployed preview. The [UI checks](#verify-the-user-experience)
use a local Chromium installation. See [why the workflow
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
| Interface changes | `pnpm test:ui` | [Design rules and rendered workflow checks](#verify-the-user-experience) |
| Administrative tools | `pnpm run test:admin` | Provisioning, permissions, safe output and synthetic Home Dev checkpoint monitoring |
| Agent skills | `python3 -B -m unittest discover -s test/skills` | Repository mappings, exact Dot assignments and resolution. [Portable UI inventory](../test/skills/test_material_inventory.py) positive and negative cases |
| Preview catalog | `node --test scripts/updates/*.test.mjs` | Publication and artifact validation |
| Native client | [Android build and device checks](android.md) | Debug build, native tests, lint and device behavior |
| Documentation | `pnpm docs:check` and `pnpm test:docs` | Structure, links and checker behavior |

`pnpm test` covers the workspace tests and administration scripts. Run skill,
catalog, UI and documentation checks separately. If the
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
  partial counts or outbox rows. For the normalized JSON limit, use retained
  fields such as breadcrumb messages with characters that expand under JSON
  escaping. The [size regression](../packages/protocol/src/normalize.test.ts)
  checks that compaction retains the event ID, message and exception. Unknown
  extra fields are discarded before the size check.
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

## Check a Dot assignment

Use an isolated event database, a new session directory and the
[fake Gmail provider](../apps/server/test/dotmail.fixture.ts). Keep all
identities, messages and keys synthetic. Run the server, web, native and
skill checks above. Record live consent or receipt separately only when
authorized.

1. Test [owner consent](../apps/server/src/dotmail/routes.test.ts), refusal,
   lost access and [damaged storage](../apps/server/src/dotmail/grants.test.ts).
   Connect, enter a valid recipient and save on the [settings screen](../apps/web/src/components/dotmail-settings.test.tsx).
   Expect no email. Verify account isolation and check logs for exposed
   callback codes or provider details. Load 77- and 254-character addresses,
   turn Dot Off and edit the address. Reject a 255-character address.
2. In [All projects](../apps/web/src/routes/dot-flow.test.tsx), use similar
   issue titles and different releases. Cancel with No, Escape and Android
   Back. Expect zero sends. Confirm once with Polish instructions, then
   repeat on another issue from detail without instructions. Check each
   [message](../apps/server/src/dotmail/render.test.ts), issue link through
   sign-in and exact event against both clients. With empty instructions,
   confirm that both MIME parts preserve a description ending in a separate
   `SYNC / configuration` line. For a multiline report over 512 characters,
   check the selected event’s title in both parts, absence of report details
   and the original event row on replay. Change the omitted message during
   sender verification and expect zero sends. Reject unsafe titles, extra
   lines in short messages, sensitive labels and unsafe
   [diagnostics](../apps/server/src/dotmail/notice.test.ts).
3. Pass each ID to the [skill](../test/skills/test_sentrybox_assignment.py).
   Check a single authenticated read, repository mapping and exact evidence.
   Expire the original event, reuse the SDK ID and verify that the
   [receiver](../apps/server/src/dotmail/receiver.test.ts) refuses substitution.
   Delete an accepted issue and reuse its client confirmation ID for a
   different issue. Read both assignment IDs from the MIME messages. The
   first must return `404` and the second must identify only the new issue.
   Test missing and ambiguous mappings separately.
4. Race [confirmations](../apps/server/src/dotmail/assign.test.ts) and lose
   the response after acceptance. Expect at most one submission. Confirm
   again only after a definite refusal. Change the address, disconnect or
   switch Off on another device with the dialog open. A stale confirmation
   must send nothing. Check visibility after refresh on both clients,
   including the [mobile shell](../apps/web/src/mobile/shell.test.tsx).
   Verify the [Android route restrictions](../apps/mobile/android/app/src/test/java/com/sentrybox/mobile/DotRoutesTest.kt).
5. [Restore a synthetic schema 015 backup](../apps/server/src/storage/migration-upgrade.test.ts)
   with pending mail and a fresh session directory. Open twice. Expect schema
   016, archived history, no active assignments, Dot Off and zero provider
   calls. Separately [restart with Dot enabled](../apps/server/src/runtime-shutdown.test.ts)
   and check that elapsed time cannot trigger a submission.
6. Reopen schema 016 with a [fresh binding](../apps/server/src/dotmail/routes.test.ts).
   Test both accepted and unknown decisions. With Dot enabled, check
   **Dot · Unavailable** in both clients, no old ID or instructions and
   no second submission. Turn Dot Off and verify the status disappears.

## Verify the user experience

After the workspace build, install the browser for the pinned Playwright
version with `pnpm exec playwright install --only-shell chromium`. Run `pnpm test:ui`
from the root. The [quality job](../.github/workflows/ci.yml) runs the UI
checks alongside the application tests. To isolate a failure, run the
relevant check separately.

| Check | What to inspect |
| --- | --- |
| `pnpm design:check` | [Design rules](design-system.md), token aliases and contrast, generated assets, colors, type, spacing, shape, elevation, motion, JSX controls, named templates and inventory coverage. Fix the source. Never grandfather a new violation. |
| `pnpm test:a11y` | Serious and critical axe violations on primary viewports in both themes. Inspect the reported elements and their accessible names in context. |
| `pnpm test:visual` | [Rendered workflows](../scripts/ui/README.md), reference images, overflow, focus return and desktop density. Inspect the captures in the output directory printed by the runner. |

### Verify motion and interruption

Run `node scripts/ui/check.mjs motion` to isolate the
[motion checks](../scripts/ui/motion.mjs) included in the visual and combined
gates. For local recordings use an empty `UI_OUTPUT` directory and set
`UI_MOTION_VIDEO=1`. Recordings are optional and stay outside Git.
Check both themes and system motion preferences. The filter trigger and
selection keep their target geometry. The interruption pass pauses the
live effects before Escape. The old draft must disappear, focus must return
and reopening must reflect only applied filters. Check the separately mounted Dot confirmation on Android, including dismissal without sending. Compare narrow Web against
Android to catch accidental viewport-based switching. Repeat with actual
Android Back on the emulator.

In **Save current view**, enter a name and rotate into landscape with the
keyboard open. The entire focused input must stay above the keyboard. Return
to portrait, check the unchanged draft and verify that the action remains
reachable. The workspace journey also reproduces the short 844 × 118 CSS px
viewport measured on Android 16.

### Compare visual references

Run `pnpm build` before browser checks, including after server login changes.
Set `UI_OUTPUT` to an empty directory outside the checkout for evidence.
To also inspect installed Chrome, run `UI_CHROME=1 pnpm test:a11y`.
Keep the pinned Chromium browser for reference comparisons.
The [screen inventory](design-system/screens.md) maps each file to a
scenario. CI supplies `UI_BASE_SHA` to identify new feature files.
The static checks do not prove runtime layout, copy or gesture behavior.

These checks use synthetic records. The browser runner starts its own
loopback server. Compare full-size screenshots even when the automated
check passes. It compares average colors in tiles to tolerate font
rasterization differences, so small defects can escape detection.
To prepare a proposed reference change locally, run
`node scripts/ui/check.mjs capture`. Review the generated captures against
the previous rendering before copying only the intended `*.tiles.png`
files into `scripts/ui/references/`. Explain each change in the PR and run
the checks again. Preserve unresolved differences for review.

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

Require 4.5:1 contrast for ordinary text and 3:1 for large text and
essential control boundaries. Preserve at least 90% of the complete
desktop rows at each reference size and the number of steps to primary
operations. Check 48 × 48 CSS pixel phone targets and verify effective
48 dp hit areas on the device. Require zero serious or critical axe
violations, zero unreviewed image changes, no page overflow and no
unresolved blocking accessibility or data-scope failure.

### Compare the Issues workflow

1. Compare **All projects** on web, then select **IntexuraOS** and inspect
   **#41**. On Android use [V21-list](#compare-android-screens) and **#319**.
   In both clients open and dismiss Filters, inspect the issue, expand
   stack frames, open the available actions and return to the list.
   Verify project, filters and occurrence identity. Count the steps on the
   starting revision from the [audit](design-audit.md) and on the candidate.
2. Capture the list, filters, details and actions at 390 × 844 on mobile
   and 1440 × 900 on desktop in light and dark themes. Match data, viewport
   and scale before and after the change. Check mobile at 320 × 640,
   430 × 932 and 768 × 1024, plus desktop at 1366 × 768 and 1920 × 1080.
   Count fully visible rows at the same desktop size with the same records.
3. Check long identifiers, warnings, failures and empty results. Confirm
   that a swipe only reveals an action, cancel never sends email, and
   dismissing a dialog restores focus. Repeat with 200% text and reduced
   motion. Verify accessible names, reading order and reachability manually
   with the keyboard and Android TalkBack. Record device results separately.
4. Report results against the [design system](design-system.md), including
   untested states, open findings and intentional differences. Present
   the paired screenshots for [owner review](decisions.md#d16--share-material-3-across-both-clients).

### Native startup and appearance

Use a dedicated emulator with an ordinary unconfigured debug build and
the matching test APK. Run [SentryBoxStartupTest](../apps/mobile/android/app/src/androidTest/java/com/sentrybox/mobile/SentryBoxStartupTest.java)
on that device. Keep device tests separate from the Gradle unit tests.
For a real switch check, disable system UI demo mode and leave SentryBox
open. Change Android appearance from light to dark and back. Verify the
foreground of the status icons and navigation indicator against the
window background immediately after each change. Repeat with the content
theme fixed to the opposite scheme. The native window follows Android.

Check the native WebView recovery message independently of the React error
states. Inspect the instruction in both system schemes, at normal and 200%
font scale, and in a short landscape window. Scroll to the last word.
Use `webViewUnavailableShowsNativeRecovery` to exercise the isolated test
surface. Never downgrade a system WebView for QA. Restore temporary
device settings.

### Refresh README screenshots

Use the same revision as the change and a clean, offline test profile.
Retain the original PNGs, viewport, build identity and routes for review.
Do not use live project data or an image editor. A QA screenshot proves
the rendered layout for that fixture only. Retain the captions and demo
indicators. Verify every [README image](../README.md#screenshots) after refresh.

**Web** — after `pnpm build`, run the following command at the root with
Chrome installed. It exercises the real console with the fixed demo clock.

```sh
UI_OUTPUT="$(mktemp -d)"
export UI_OUTPUT
UI_CHROME=1 node scripts/ui/check.mjs capture
```

Inspect `web-light-1440-100pct-list.png` and `web-dark-1440-100pct-detail.png`
in that directory at 1440 × 900. Copy them unchanged to
`docs/images/web-issues.png` and `docs/images/web-detail.png` respectively.
Use the full frames. Leave the tile maps from this Chrome run out of Git.

**Android** — use a separate clean checkout without operator configuration
or signing inputs. Complete the [ordinary debug build](android.md#build-and-evidence)
first. Keep its APK elsewhere if comparing packages. With Node 22.23.2,
run this from the repository root to produce the offline fixture assets.

```sh
pnpm --dir apps/web exec vite build test/mobile-ux --base ./ --assetsDir ux-assets \
  --outDir "$PWD/apps/mobile/android/app/build/ux-assets/public" --emptyOutDir
```

Use the Android build environment for this debug-only target.

```sh
cd apps/mobile/android
./gradlew :app:assembleDebug -PuxAcceptance=true
```

Check the package ID `com.sentrybox.mobile.ux` and the `SB_UX_ONLY` marker
in `assets/public/index.html`. The [Gradle guard](../apps/mobile/android/app/build.gradle)
requires that exact task. The QA and regular debug APKs share an output
path. Never publish the QA build. Check the normal package separately for
the absence of that marker, `V21-list` and `ux-assets`.

On a dedicated emulator, install only that QA package, select **V21-list**
and start fresh. The current images use Android 16 API 36 at 780 × 1688 px,
320 dpi, 100% font scale and System appearance. System UI demo mode supplies
a fixed status clock. Capture Dashboard and Issues in light mode, then open
**#319** in dark mode. Wait for fonts and transitions. Use
`adb -s "$EMULATOR_SERIAL" exec-out screencap -p > "$CAPTURE_FILE"`
for each full frame. Check for private notifications and keep both system bars.
The destination filenames are `android-dashboard.png`, `android-issues.png`
and `android-detail.png` under `docs/images/`. Document any different device,
mode or fixture in the change. Restore temporary emulator settings.

### Verify the guide with a fresh contributor

Give two independent contributors a clean copy of the same candidate and
the same task. Exclude prior conversations, private notes, other attempts
and the expected component tree. Have each record where they found every
decision, including integration and any unresolved product behavior.
Use the [repeatable exercise](design-system/workflow.md#fresh-contributor-exercise)
and keep prototypes outside production discovery globs. Run the normal
checks on the untouched candidate. Use a test-only harness to load both
prototypes against the real shared code. Do not register an exercise route,
modify production discovery or weaken the checks. Compare observable
behavior, rendered controls and pixels under identical conditions.
Repeat after addressing any conflicting instruction. This checks only
the sampled decisions. Continue the rendered and device checks above.

### Compare Android screens

After the web tests, run `pnpm dev:web:fixtures` and open
`http://127.0.0.1:4173/test/mobile-ux/?scenario=V21`. This renders the
[mobile shell](../apps/web/src/mobile/shell.tsx) with a fixed clock,
synthetic projects and local actions. Replace the scenario ID in the URL
to start each case fresh. Use the dashboard **Open issues** shortcut to
include hidden issues. The ordinary Issues tab can show fewer rows.

| Scenario | V2.1 reference | What to compare |
| --- | --- | --- |
| `V21`, `V21-loading` | 01–02 | Compare the quiet dashboard with its loading state. Check the positions of navigation, refresh, metric tiles, trend and project rows. Capture the delayed response within eight seconds. |
| `V21` | 03A–C and all selected | Open the project picker. Check Single, Multiple, Select all and Clear all. Test search with and without text, favorite toggles, cancellation and disabled Apply. |
| `V21-list` | 04, 08–10 | Check long project names beside environment and age. Open time range, filters and Save. Check Reset, Apply, cancel and keyboard clearance. This snapshot includes a more recent issue in another project, so row order differs from the quiet dashboard. |
| `V21-list`, `V21-assigned`, `V21-history` | 05–07 and long history | Open #319 before and after assignment and with 128 events. Check stack expansion, occurrence boundaries, timeline, Raw JSON and the actions sheet. Compare the component examples in place. Capture the right swipe on #319 and left swipe on assigned #318 separately, framing only the affected card. |
| `V21` | 11, view options and 12 | Check saved filters, the separate menu target, bottom sheet and deletion prompt. Check the host, installed version, hidden issues and access to existing settings below About. |

Use the V2.1 examples to check workflow coverage. For migrated controls
apply the [design system](design-system.md) when the old styling differs.
Place each approved PNG beside the matching capture at 390 × 844. Account
for system bars when comparing a browser viewport with a device image.
Record the revision, scenario, viewport, differences and any untested states.
Repeat affected interactions at narrow widths, in dark mode and with larger
text. Check touch areas against the design system, focus return, Back
and scrolling. Verify target sizes in dp and the software keyboard on
Android. A resized browser only approximates device behavior.

Use the [supported actions](android.md#triage-on-the-phone) as the boundary
for comparison. Record unsupported mockup examples separately, including
live saved-view counts, rename, snooze, undoing email and a separate trend
screen. Test New and Reopened from the dashboard. The Filters sheet has
no independent first-seen or reopened ranges. The fixture supplies sample
source lines for the latest occurrence to exercise the renderer. Current
ingestion omits those snippets. Check the earlier occurrence without them.
Report visual review separately from device and release acceptance.
