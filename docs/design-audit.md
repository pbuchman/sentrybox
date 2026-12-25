# Material 3 baseline audit

[Project map](README.md) · [Operator workflows](product.md) · [Visual checks](testing.md#verify-the-user-experience)

This record describes revision `6a2e00cdd3f8f64926494d97850f585590256864`
before migration. Keep these measurements fixed when evaluating later revisions.
A finding here describes the baseline only.

## Compare the same task

These original full frames show synthetic records at the baseline revision.
Use the README captures from the revision under review for comparison.
Images in the right column follow the current checkout. Open the links
at the migration commit to reconstruct that specific comparison.

| Task and fixture | Original | README |
| --- | --- | --- |
| Web, all projects, light | [Issues before](images/before-m3/web-issues.png) | [Issues](images/web-issues.png) |
| Web, IntexuraOS #41, dark | [Detail before](images/before-m3/web-detail.png) | [Detail](images/web-detail.png) |
| Android, V21-list, light | [Issues before](images/before-m3/android-issues.png) | [Issues](images/android-issues.png) |
| Android, V21-list #319, dark | [Detail before](images/before-m3/android-detail.png) | [Detail](images/android-detail.png) |

Web frames are 1440 × 900. Android frames are full 780 × 1688 px
emulator captures from the offline QA APK. The status clock and system
indicators can differ. The app identity, project scope, issue, occurrence,
visible records and controls are the review targets. The highlighted
source line is fixture text. Follow the [capture procedure](testing.md#refresh-readme-screenshots)
for a new revision. Never replace the baseline with a newer rendering.

## Evidence

On 25 December 2026 the audit used a clean source archive, local synthetic
fixtures and Chrome 159.0.8154.113 on macOS. Playwright captured 75 cases
in each of the light and dark schemes. Each case has a viewport PNG, an
accessibility tree, control dimensions and an axe-core 4.14.1 result outside
the checkout. Case counts include consecutive states of the same screen.
The server login cases used the HTML returned by `renderLogin(state, "/")`
without contacting Google.

To repeat, use [the synthetic console](../README.md#try-the-console-locally)
with a fresh browser context per case, UTC, default font size and 100% zoom.
For the mobile shell follow [the V2.1 cases](testing.md#compare-android-screens).
For S5 cases open `/test/mobile-ux/`, choose the named scenario and
**Start fresh**. Wait for the requested state and fonts before measuring.
Capture the delayed skeleton within eight seconds.

| Surface | Cases per scheme | Viewport in CSS pixels | Captures with serious axe findings, both schemes |
| --- | ---: | --- | ---: |
| Android React shell | 44 | 390 × 844 | 38 of 88 |
| Web console | 22 desktop and 5 narrow | 1440 × 900 and 390 × 844 | 30 of 54 |
| Server login | 4 | 390 × 844 | 0 of 8 |

The WCAG A and AA checks through 2.2 reported 37 low-contrast nodes and
318 label mismatches across 68 captures, including repeated elements.
No critical axe findings appeared. Review each mismatch in context before
changing a name, especially where a control includes counts or metadata.
The only console error observed was a missing development `/favicon.ico`.

The all-projects fixture showed all seven rows at 1366 × 768, 1440 × 900
and 1920 × 1080. The first row started at y = 176.39 and each row measured
62 CSS pixels. At 768 × 1024 the seven rows measured 94 pixels each.
Keep all seven visible on desktop to meet the 90% retention threshold.
The small dataset caps this test. Also compare row height and first-row
position so that extra whitespace remains visible to reviewers.
Neither list overflowed the page horizontally at widths 320, 390, 430
or 768. These checks do not establish that every nested label fits.

## Surface and component inventory

Each row names the baseline paths or fixtures, the components to review
together and the closest Material pattern. Preserve the [investigation
contract](specification.md#investigating-a-matching-event) where a generic
pattern lacks diagnostic context.

| Surface | Captured cases and component families | Review against |
| --- | --- | --- |
| Android Dashboard | `V21` quiet overview, expanded projects, environment disclosure and `V21-loading`. Header actions, refresh, bottom destinations, count badge, metric tiles, trend, ranked issues and project summaries. | [Navigation bar](https://m3.material.io/components/navigation-bar/overview), [cards](https://m3.material.io/components/cards/overview), [progress indicators](https://m3.material.io/components/progress-indicators/overview) |
| Android recovery | `S5-waiting`, `quiet`, `unknown`, `paused`, `first`, then Refresh in `refresh`, `catalogue` and `library`. Receipt state, retry, stale values and notices. | [Accessibility](https://developer.android.com/guide/topics/ui/accessibility/apps) and [product states](product.md#connect-an-application) |
| Android project drawer | Single, multiple, search match, no match, select all and clear all. Search, favorites, segmented selection, checkboxes and Apply. | [Bottom sheets](https://m3.material.io/components/bottom-sheets/overview), [search](https://m3.material.io/components/search/overview) |
| Android Issues | `V21-list` list, period sheet, custom UTC, Filters, Save, Dot confirmation, right swipe on #319 and left swipe on #318. Chips, selection groups, text inputs, environment, severity, issue state and independent assignment action. | [Chips](https://m3.material.io/components/chips/overview), [text fields](https://m3.material.io/components/text-fields/overview), [lists](https://m3.material.io/components/lists/overview) |
| Android detail | #319, expanded stack, previous occurrence, timeline, identifiers, raw JSON, actions and resolution prompt. Also `V21-assigned` and `V21-history`. Includes frame selectors, source context, timestamps, occurrence controls and Dot state. | [Icon buttons](https://m3.material.io/components/icon-buttons/overview), [dialogs](https://m3.material.io/components/dialogs/overview), [type scale](https://m3.material.io/styles/typography/overview) |
| Android Views and Settings | Saved views, options, cancellation of shared deletion, account, hidden list, Dot, notifications and updates disclosures. Includes theme controls, connection, About and sign-out actions. | [Lists](https://m3.material.io/components/lists/overview), [switches](https://m3.material.io/components/switch/overview), [dialogs](https://m3.material.io/components/dialogs/overview) |
| Web shell | Expanded and collapsed navigation, picker, new project, account menu, settings, appearance and shortcuts. Includes skip link, health indicator, project counts, avatar and preferences. | [Navigation drawer](https://m3.material.io/components/navigation-drawer/overview), [menus](https://m3.material.io/components/menus/overview) |
| Web queue | All projects, IntexuraOS, empty fixture, resolved, hidden, filters, range, saved views, quick look, batch selection and deletion prompt. Includes search, sorting, refresh, table or cards, activity, copy, tooltips and action toolbar. | [Checkboxes](https://m3.material.io/components/checkbox/overview), [buttons](https://m3.material.io/components/buttons/overview), [chips](https://m3.material.io/components/chips/overview) |
| Web detail | IntexuraOS #41, History, Older and Jump to stack. Breadcrumbs, group actions, release and occurrence metadata, export, stack, application context, logs and retained evidence. Repeat list, filters, saved views, preview and detail at narrow width. | [Lists](https://m3.material.io/components/lists/overview), [dialogs](https://m3.material.io/components/dialogs/overview) and the evidence contract |
| Server login | Start, denied, expired and unavailable. Brand mark, message, identity button and recovery links. Keep inline styling independent of protected resources. | [Google sign-in branding](https://developers.google.com/identity/branding-guidelines) |

## CSS census

The census parsed all 16 CSS files under `apps/web/src` with PostCSS.
Counts represent distinct authored literals per group, including declarations
inside media queries, custom properties and fallbacks. The union removes
duplicates across groups.

| Directory | Files | Declarations | Colors | Font sizes | Corner sizes | Spacing | Shadows | Durations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `styles` | 4 | 2,015 | 68 | 25 | 14 | 57 | 8 | 4 |
| `mobile` | 11 | 1,767 | 64 | 21 | 21 | 51 | 8 | 3 |
| `components` | 1 | 171 | 14 | 7 | 6 | 13 | 2 | 0 |
| Union | 16 | 3,953 | 136 | 43 | 27 | 74 | 18 | 6 |

Normalize whitespace, case, three-digit hex and named black and white.
Count hex, RGB and transparent colors. Keep distinct units, including
percentages, signed lengths and zero. Count size literals in fonts and
font-size declarations, the four mobile text variables, all radius
properties, gaps, margins, padding and space tokens. Count whole box-shadow
expressions including shadow tokens, excluding bare variable references.
Count animation and transition durations separately from layout lengths.
Inline SVG, JSX and server HTML are outside these totals.

## Findings and retest criteria

No P0 wrong action or inaccessible workflow was reproduced in these cases.
No shared status, email or permanent deletion was submitted.

| Priority | Baseline evidence | Change and verification |
| --- | --- | --- |
| P1 | Dashboard `.sb-refresh-status` uses `#8a9695` on `#f4f7f7` at 12 px, giving 2.83:1. Error badges and highlighted code use `#c93b2b` on `#feeceb` at 4.44:1. | Use separate text and container roles. Measure at least 4.5:1 on the actual backgrounds in both themes. [Contrast guidance](https://developer.android.com/guide/topics/ui/accessibility/apps) |
| P1 | Mobile project trigger shows “6 projects” but announces “All projects”. Web account trigger shows “Alex” but announces “Account menu”. Axe also flagged metric buttons, saved views, project counts, issue links and batch actions. | Include visible labels in the accessible name. Preserve scope, event identity and intent in accessible descriptions. Check voice and keyboard operation alongside [label in name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html). |
| P1 | Mobile Back and Refresh measure 44 × 44 CSS pixels. Filters and Issue actions are 46 pixels high. On the first list assignment button, vertical centerline hit tests with `elementFromPoint` reached 44 pixels at width 390, including its pseudo-element. | Increase the interactive area without covering the neighboring issue link. Check [48 dp targets](https://developer.android.com/guide/topics/ui/accessibility/apps) on Android and measure CSS geometry separately. |
| P2 | Mobile `issues.css` and `detail.css` render dev on different dark backgrounds, `#432c63` and `#382354`. The list explicitly colors warnings while detail only overrides error and fatal. | Reuse environment and severity roles. Test the same values side by side, including unknown environments. [Color roles](https://m3.material.io/styles/color/roles) |
| P2 | Web `--blue` is purple, mobile `--sb-accent` is green. Dot uses nested fallbacks across both vocabularies. Icon paths live in separate `icons.tsx` and `glyph.tsx` modules. | Share [system and component tokens](https://material-web.dev/theming/material-theming/) and icon geometry. Keep product marks distinct. Test both schemes and selected, disabled, pressed and focused states. |
| P2 | Saved view deletion uses `window.confirm`, while issue resolution uses a sheet with an alert dialog. | Preserve explicit confirmation, cancellation and focus return. Verify native Back and Escape before approving any replacement. [Dialogs](https://m3.material.io/components/dialogs/overview) |
| P3 | The census found 27 corner literals and six motion durations. Mobile sheets use 22 px corners while list surfaces use 12 px. | Map intentional variants to [shape](https://m3.material.io/styles/shape/overview) and [motion](https://m3.material.io/styles/motion/overview) roles. Verify reduced motion and review density. |

## Coverage limits

- The mobile fixture starts inside the shell. Inspect startup, splash, unsupported
  WebView, offline retry, pending sign-in, session loss, alert routing,
  notification permission, keyboard, Back, TalkBack and the updater on Android.
  The native deletion prompt was dismissed automatically. Its capture shows
  the resulting sheet. The software keyboard and 200% text still need device review.
- Web fixture coverage stops before provisioning success, one-time integration
  data, session failures, every empty/error variant, delivery retry, partial
  batch failure and owner-only Dot operations. Use synthetic provider and
  server scenarios for success, disabled, rejected and uncertain outcomes.
  Preserve the [Dot verification boundaries](testing.md#check-a-dot-assignment).
- Browser snapshots cannot verify physical target size, external sign-in,
  notification delivery, an installed update or production behavior. Compare
  the migrated revision with these cases and report gaps separately.
