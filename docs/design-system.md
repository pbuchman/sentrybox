# SentryBox design system

[Project map](README.md) · [Interface workflow](development.md#changing-the-interface) · [UI checks](testing.md#verify-the-user-experience)

Operators need to identify the project, environment, issue and exact occurrence
before taking an action. Keep that identity visible through filtering,
navigation, refresh, confirmation and recovery. Use the same language and
interaction model in the web console and the React UI embedded in Android.
Preserve the desktop comparison table and phone controls reachable by thumb.

## How to make a change

Start at the **screen** and work down this table. At the first gap, fix
the shared layer that owns it. A feature supplies data, copy and behavior.
Its visual decisions already belong to shared components.

| Decision | Source of truth | Required outcome |
| --- | --- | --- |
| Which view am I editing? | [Screen inventory](design-system/screens.md) | Match client, entry, owner component, composition, return path and scenario. Preserve existing behavior when editing. |
| Which layout do I use? | [Template decision table](design-system/templates.md#decision-table) | Pick exactly one root for a new view. Place content in the named slots in order. |
| How does the task work? | [Interaction patterns](design-system/patterns.md) | Choose immediate or staged changes, state transitions, focus, cancellation and feedback. |
| Which control do I render? | [Components](design-system/components.md) | Pass the documented intent and accessible name. Use the same action and label on both clients. |
| Where do color, typography and spacing come from? | [Foundations](#foundations) and [token reference](design-system/tokens.md) | Use the component defaults. Only the shared implementation assigns visual roles. |

For a new screen, follow [the new view procedure](design-system/workflow.md#add-a-view).
For an edit, follow [the existing view procedure](design-system/workflow.md#change-a-view).
For a missing choice, follow [the component procedure](design-system/workflow.md#extend-the-system)
before writing feature JSX. Do not copy the CSS of an older screen.
Use [the acceptance checklist](design-system/workflow.md#finish-the-change) for every path.

For another application, start with the [portable migration skill](../skills/adopt-material-3/SKILL.md).
Use this guide as the implementation reference for SentryBox.

Run `pnpm dev:web:fixtures` and open `/test/design-system/` on the printed
origin. Switch theme and select each example under **Screen template**.
The [working examples](../apps/web/src/design-system/template-examples.tsx)
are executable compositions. Keep the catalog and synthetic records out of
production entry points.

## Foundations

SentryBox applies [Material 3 Expressive](https://design.google/library/expressive-material-design-google-research)
using a fixed palette
and [design tokens](https://m3.material.io/foundations/design-tokens/overview).
The following numbers and decisions are product choices. They apply equally
to both clients. Edit raw values only in [tokens.css](../apps/web/src/design-system/tokens.css).
Run `pnpm design:sync` after a change. It regenerates the token reference,
public sign-in variables, favicon, README mark and both native resource
files for the [Android recovery screen](design-system/screens.md#android).
Review all six outputs. The recovery screen cannot load web fonts. It uses
the system sans-serif fallback with scaled native body text and the same
surface, foreground and screen inset roles as the embedded client.

### Emphasis by task

Use [D18](decisions.md#d18--vary-emphasis-by-task) across both clients.
Start with what the operator must distinguish at a glance.

| Task | Shared treatment | Preserve |
| --- | --- | --- |
| Review totals | Dashboard heading, one large total, grouped secondary metrics | Visible time scope for every count. Numbers are never implicit filter selections. |
| Find a destination or take action | Current destination, selected symbol and shape, one primary command | Target geometry, reading order, visible focus and action intent |
| Compare similar issues | Compact collection title, aligned columns and quiet panels | Identifiers, environment, severity, counts and row density |
| Read an occurrence or stack | Stable evidence surfaces and local code scrolling | Exact occurrence, original label and copyable content |
| Change a preference | Tonal grouping, clear section headings, distinct setting rows | Immediate changes versus explicit submission, persistence scope |
| Enter or recover | Brand or instruction heading followed by a readable panel | Independent sign-in and native recovery when the app cannot load |

### Color

Use [paired roles](https://m3.material.io/styles/color/roles). The primary
teal is `#0D6E61` in light mode and `#85D6C6` in dark. Honor System, Light
and Dark. Let `color-scheme` and `light-dark()` resolve roles. Never branch
on theme in a feature to pick a different paint.

| Context | Background | Foreground |
| --- | --- | --- |
| Screen background and separate reading panels | canvas and panel respectively | on-surface for content, on-surface-variant for supporting text |
| Group of settings or fields | panel | on-surface, primary for headings |
| Dialog or menu | surface-container-high | on-surface |
| Selected control | primary-container | on-primary-container |
| Main action | primary | on-primary |
| Error, warning, success, info or dev | corresponding container | matching on-container |
| Destructive confirmation or fatal level | error | on-error |
| Desktop rail and inverse message | inverse-surface | inverse-on-surface, inverse-primary for actions |

Use outline for interactive boundaries, outline-variant for separators
and primary for keyboard focus. A label or symbol must convey meaning
independently of color. Use the [badge mapping](design-system/components.md#meaning-and-status)
for API values. Never infer environment from project names.

### Typography

Use the following [type roles](https://m3.material.io/styles/typography/applying-type).
The size, line height and tracking below are CSS pixel equivalents at the
default 16 px root. Font size and line height use rem. Allow text enlargement.
The shared template supplies heading tracking. Body and controls have normal
tracking. Inter renders interface text and JetBrains Mono renders code.
Both are local. Preserve the system fallback when fonts are unavailable.

| Content | Role | Size / line height | Weight | Tracking |
| --- | --- | --- | --- | --- |
| Standard screen heading | `--type-screen-title` | 24 / 32 | 700, 800 for emphasis | −0.5 |
| Dashboard heading | `--type-dashboard-title` | 28 / 36 | 800 | −0.8 |
| Main count | `--type-metric-primary` | 45 / 1.15× | 800 | inherited |
| Secondary count | `--type-metric-secondary` | 28 / 1.25× | 700 | inherited |
| Group or section title | `--type-section-title` | 18 / 24 | 650 | −0.25 |
| Card or setting title | `--type-card-title` | 16 / 22 | 650 | −0.2 |
| Body, state explanation | `--type-body` | 14 / 20 | 400 | 0 |
| Hint, timestamp, description | `--type-supporting` | 12 / 16 | 500 | 0 |
| Action or chip | `--type-action` | 14 / 20 | 600 | 0 |
| Compact status label | `--type-badge` | 11 / 16 | 650 | 0 |
| Identifier, diagnostic code | `--type-code` | 13 / 20 | 400 | 0 |

Dense tables, history selectors and stack frames retain the scale in the
[screen inventory](design-system/screens.md). Preserve whole identifiers
for copy and accessibility. Wrap long prose, constrain source text to its
own scroll region and keep the page free of horizontal overflow.

### Spacing, shape and depth

| Relationship | Token | Default |
| --- | --- | --- |
| Title to description | `--space-title-description` | 4 px |
| Icon to label, neighboring actions | `--space-icon-label` | 8 px |
| Adjacent collection items | `--space-card-gap` | 12 px |
| Inner panel, outer screen, form field gap | `--space-card-padding`, `--space-screen-padding`, `--space-fields` | 16 px each |
| Header to content or status | `--space-section-gap` | 24 px |
| Separate content groups | `--space-group-gap` | 32 px |

Use the [shape scale](https://m3.material.io/styles/shape/overview) with
flush edges for dense rows and sm for metadata. Connected groups use
`group-start` and `group-end` for the two outside ends with xs between them.
Stacked groups use `group-top` and `group-bottom`. Use lg for panels and
settings, xl for a main total, dialog or sheet top. Sign-in and recovery pair
xl outer corners with sm inner ones. Pills tighten when selected or pressed.
Shapes belong to the shared control. A round dot can use 50%. Use 1 and 2 px
only for hairlines, optical alignment, small gaps within a connected control,
badge padding and visually hidden controls. Use the 4 px grid elsewhere. Keep ordinary
content flat. Use elevation 2 for floating controls and 3 for menus and
dialogs. Leave higher [elevations](https://m3.material.io/styles/elevation/overview)
unused until a shared overlay needs a distinct level.

### Input and motion

Use 40 px regular actions and 32 px compact chips on pointer-driven screens.
In the Android shell every target is at least 48 × 48 CSS pixels. Verify
the [48 dp target](https://developer.android.com/guide/topics/ui/accessibility/apps)
on the device separately. Respect safe areas. Provide hover only where
supported, pressed feedback, keyboard focus with a separated outline, and a
disabled state that blocks invocation. Use the motion aliases in
[shared controls](../apps/web/src/design-system/components.css).

| Property | Web, including narrow windows | Embedded Android |
| --- | --- | --- |
| Selection shape and indicator | 100 ms standard | 260 ms spring |
| Panel entrance | 200 ms standard | 350 ms spring |
| Color and opacity feedback | 100 ms standard | 100 ms standard |

Animate indicators inside stable targets. Never move a row during refresh.
The host class selects the profile. A touch target or small viewport alone
leaves Web timing intact. Reduced motion resolves durations to zero, skips
entrances and stops continuous progress effects. Keep readable busy feedback.
Never depend on animation completion for a request or dismissal.

### Boundaries

Keep the [server sign-in page](../apps/server/src/auth/login.ts) independent
of protected files. At widths up to 26 rem, use the 24 px headline so the
default title fits with the system font. Use 28 px above that width. Allow
wrapping for larger text. Its Google button follows the [provider branding rules](https://developers.google.com/identity/branding-guidelines).
System dialogs, permission prompts, keyboards and the Android installer
belong to the OS. The web cube and Android signal mark keep their distinct
geometry and share the inverse palette. All other interface icons use the
[local Material Symbols Rounded set](../apps/web/src/design-system/symbols.tsx).

Compare [the starting audit](design-audit.md) with the current
[rendered journeys](../scripts/ui/README.md). Use the [test matrix](testing.md#verify-the-user-experience).
Visual acceptance follows [D16](decisions.md#d16--share-material-3-across-both-clients).
