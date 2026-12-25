# SentryBox design system

[Project map](README.md) · [Baseline audit](design-audit.md) · [Review the Issues pilot](testing.md#review-the-issues-pilot)

Operators compare application failures under time pressure. Keep the project,
environment, error and selected occurrence readable together. Use a compact
table for comparison on a desktop and a list with reachable actions on a phone.
[D16](decisions.md#d16--share-material-3-across-both-clients) defines the
migration order and the two visual reviews.

## What uses this standard

Apply these rules to new work. The first migration covers Issues, filters,
detail, stack frames and actions. Shared tokens and icons can also affect
other surfaces. A shared accent alone does not establish that a screen has
passed review. The [legacy register](../scripts/design/legacy.txt) tracks
literal declarations still awaiting migration. The audit lists behavior
and rendering that need separate checks.

Start the [synthetic console](../README.md#try-the-console-locally) and open
`/test/design-system/` on the same origin. Inspect the examples in both
themes, including focus, pressed, disabled, busy, error and empty states
where applicable. This catalog is a development entry only.

## Foundations

Use [Material 3](https://m3.material.io/) with a fixed brand palette. Follow
the [reference, system and component token model](https://material-web.dev/theming/material-theming/).
Edit [tokens.css](../apps/web/src/design-system/tokens.css) for raw values.
Components use system roles or local aliases for those roles. A screen can
arrange controls but must not redefine their colors, type sizes or shape.

| Decision | Application |
| --- | --- |
| [Color](https://m3.material.io/styles/color/roles) | Base teal `#0D6E61`. Pair backgrounds with matching on-colors. Use surfaces for content, container tones for emphasis, outline for control boundaries and outline-variant for decorative separation. Keep the desktop rail dark in both themes. |
| [Typography](https://m3.material.io/styles/typography/overview) | Use Inter for interface text, JetBrains Mono for identifiers and diagnostics. Choose a role from the rem scale. Use title-medium for an issue card, body-medium for prose and label-medium for supporting text. The 13 px body-compact role preserves desktop data density. Allow text enlargement. |
| [Shape](https://m3.material.io/styles/shape/overview) and space | Use 4 px steps. Use none for flush edges, xs (4) for metadata, sm (8) for chips, md (12) or lg (16) for panels, xl (28) for sheet tops and full for pill controls. A 50% circle and square corners are geometry exceptions. |
| [Elevation](https://m3.material.io/styles/elevation/overview) | Use flat surfaces for rows, 1–2 for raised and floating controls, 3 for menus and dialogs. Reserve 4–5 for an overlapping transient surface that needs more separation. |
| [Motion](https://m3.material.io/styles/motion/overview) | Use fast for a control state, standard for a surface transition, and standard easing. Honor reduced motion. A delay, gesture or animation must never submit a change. |
| [Material Symbols Rounded](https://developers.google.com/fonts/docs/material_symbols) | Use the [local SVG subset](../apps/web/src/design-system/symbols.tsx). Name icon-only controls. Hide decorative icons from assistive technology. Keep the product mark and provider branding distinct. |

## Components and states

Use [controls](../apps/web/src/design-system/controls.tsx) for actions and badges.
Use [patterns](../apps/web/src/design-system/patterns.tsx) for fields, selection,
navigation and feedback. Keep native controls and document semantics where they work.
The [examples](../apps/web/src/design-system/examples.tsx) show how to compose them.
Never import catalog examples from application entry points.

- Give the primary action a filled button. Use tonal or outlined for secondary
  actions and text for low emphasis. Reserve danger for destructive intent.
  A chip toggles a filter. Use radio controls for exclusive choices and
  checkboxes for sets. A switch changes a preference.
- Keep tabs and status controls readable when text grows. A small visual
  icon can sit inside a larger target. Separate row activation from Dot,
  selection, copy and preview controls. Keep the full project name accessible.
- Use a sheet for phone filters and a dialog for confirmation. Give each
  overlay an accessible title, move focus into it and return focus to the
  trigger on dismissal. Preserve the existing request-aware mobile sheet
  when pending actions must remain mounted. Escape and Back dismiss without
  submitting. Keep the exact occurrence selected on refresh.
- Expose hover, pressed, selected, focused, busy and disabled states where
  relevant. Distinguish loading, an empty result, expired evidence, a failed
  read and stale data. Show the last successful refresh time if known.
  Confirm irreversible actions explicitly. Use a snackbar for transient
  feedback only. Never offer to undo email.

| Meaning | Visual treatment |
| --- | --- |
| Warning, Error, Fatal | Amber, red container and solid red respectively. Include the level in text or an accessible label with distinct glyphs. |
| New, Open, Resolved, Regressed, Hidden | Information, primary, success, warning and neutral roles. Never conflate local hiding with resolution. |
| Production, Staging, Development, Unknown | Production, information, dev and neutral tones. Preserve the actual environment name. Never infer it from a project suffix. |
| Dot | Label accepted, unavailable and unknown outcomes explicitly. Keep the assigned mark distinct from issue resolution. Preserve [delivery semantics](product.md#confirm-one-issue). |
| Service and freshness | Pair a health indicator with a text summary. Show failures and stale snapshots explicitly. Application errors and service availability are independent. |

## Acceptance

Use the [test matrix](testing.md#review-the-issues-pilot) in both themes.
Require at least 4.5:1 for ordinary text and 3:1 for large text and essential
control boundaries and indicators. Check [Android targets](https://developer.android.com/guide/topics/ui/accessibility/apps)
at 48 × 48 dp or larger. Measure 48 × 48 CSS pixels in the mobile shell as an
early check and verify the actual tap area on Android. Retain at least 90%
of the complete desktop rows at each reference size. Preserve keyboard access,
visible focus, zoom to 200% and the number of steps to primary operations.

Block the pilot on any unresolved P0 or P1 in its [audited scope](design-audit.md#findings-and-retest-criteria).
Require no serious or critical axe violations on tested flows, no unreviewed
image changes and no new exceptions. At final review account for every
screen and close all P0–P2 findings. Record the reason, affected surfaces
and regression test for every intentional departure from Material.
