# Rendered scenario inventory

Use Node 22.23.2 and install the pinned dependencies from the repository root.
Run `pnpm build` first so the server login fixture uses the current HTML and
tokens. Install the matching browser with
`pnpm exec playwright install --only-shell chromium`.

Run `pnpm test:ui` for the combined gate. See the [testing guide](../../docs/testing.md#verify-the-user-experience)
for focused commands, screenshot review and device verification. Set
`UI_OUTPUT` to an empty directory outside the checkout to retain artifacts.
For an additional local comparison, `UI_CHROME=1` selects installed Chrome.
Use the pinned Chromium browser for proposed reference maps.
At the default scale, the 390 px Android Status group, the 1440 px web
settings navigation and the 390 px login title each occupy a single line.
Verify the same geometry in CI with Linux font metrics.

## Coverage

[check.mjs](check.mjs) runs each row in light and dark. Every primary state
has a screenshot, tile comparison and axe scan in the combined gate.
Additional viewport runs repeat the interactions and geometry checks.
All dimensions below are CSS pixels. The enlarged text runs set the root
font size to 200%.

| Journey                         | Primary viewport | Interaction and states                                                                                                                                                                                                                                                       |
| ------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Issues on Android](issues.mjs) | 390 × 844        | In V21-list, dismiss Filters, filter to prod, inspect #319 and expand a frame. Cancel the shared status change, check focus and return with the filter intact.                                                                                                               |
| [Issues on web](issues.mjs)     | 1440 × 900       | Count complete rows, choose IntexuraOS, dismiss and reapply Filters, inspect #41 and its event, expand library frames, open actions and return.                                                                                                                              |
| [workspace](journeys.mjs)       | 390 × 844        | Dashboard, project picker, multi-select search, saved views and settings. Cancel deletion, then save and delete a fixture view. Verify focus, unavailable push, Dot and update states. Check both choices together at 390 px, then use Later and find the offer in Settings. |
| dashboardStates                 | 390 × 844        | Loading, waiting for the first event, failed dashboard and successful retry.                                                                                                                                                                                                 |
| notifications                   | 390 × 844        | Select production only, verify the draft, open confirmation and cancel.                                                                                                                                                                                                      |
| diagnostics                     | 390 × 844        | Empty hidden list, custom time range, cancel Dot assignment, inspect 128 occurrences, step back and expand Raw JSON.                                                                                                                                                         |
| mobileEntry                     | 390 × 844        | Retry a failed session check, cancel pending login and return to the sign-in screen.                                                                                                                                                                                         |
| consoleTools                    | 1440 × 900       | Project picker, new project dialog, saved views, four settings sections, empty project, batch selection, quick look and history. Cancel view deletion, local reset and batch deletion.                                                                                       |
| signIn                          | 390 × 844        | Server-rendered sign-in, expired, denied and unavailable responses. Check the keyboard focus and local link destination.                                                                                                                                                     |
| catalog                         | 1440 × 900       | Action feedback, selected project, segmented control, event dialog, filter sheet and navigation rail.                                                                                                                                                                        |
| templates                       | 1440 × 900       | Select dashboard, collection, detail, diagnostic, authentication, settings and form layouts. Dismiss both sheet types and the confirmation dialog. Check the underlying screen, unsaved draft and keyboard focus return.                                                     |

Additional Issues runs cover Android at 320 × 640, 430 × 932 and 768 × 1024,
web at 1366 × 768 and 1920 × 1080, and enlarged text on both primary
viewports and 320 × 640 web. Each other journey repeats at 320 × 640.
The narrow workspace journey also checks that navigation wraps at 200%
text and returns to a single row at 100%. Window layout errors fail the run.
This gives 56 reduced-motion runs with 132 primary viewport states.

[Motion](motion.mjs) adds 12 runs without reference images to `visual`
and `all`. These cover the 390 × 844 Android fixture and Web at 1440 × 900
and 320 × 640 in light and dark with both motion preferences. Check
selection, panel entry, interruption, dismissal, restored focus and
applied state. Use the [recording instructions](../../docs/testing.md#verify-motion-and-interruption)
for playback. Choose `motion` to run only these cases.

At 320 × 640, `workspace` and `consoleTools` also open the deletion
dialog for an 80-character saved view name. At 200% text, the heading,
**Cancel** and **Confirm deletion** must fit inside the dialog.
Focus starts on **Cancel**. Shift+Tab must reach the message, End must
scroll it and Tab must return focus to **Cancel**. The Android fixture
then confirms deletion and checks focus on a surviving view. The web
fixture cancels deletion and verifies that the view remains available.

The workspace journey checks the Dot summary immediately upon opening,
before the browser dispatches its asynchronous toggle event. The connection
status must be visible exactly once in both positions.

The runner blocks external requests and API calls. Android uses the
[offline scenarios](../../apps/web/test/mobile-ux/scenarios.ts).
`V21-notifications` offers choices without enrollment or saving.
`V21-updates` offers a preview without downloading or installing.
`mobileEntry` mounts the real Android entry with a local bridge stub.
`signIn` serves the built `renderLogin` output through request interception.
These checks do not verify a provider, a real account or native device behavior.

## Adding coverage

Add a function in [journeys.mjs](journeys.mjs) and register it in
`journeys`. Use a stable function name, wait for the intended accessible
state, call `check` with a unique state name and verify the outcome.
Add an inventory row and review the full captures in both themes. Missing
or unused maps fail the visual gate. Inspect any `*.diff.png` files in
the output directory. Never copy full screenshots into
`references/`. The averages in [images.mjs](images.mjs) detect broad
changes and can miss individual clipped labels or small icon defects.
