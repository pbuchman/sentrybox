# Components

[Design system](../design-system.md) · [Interaction patterns](patterns.md) · [Templates](templates.md)

Import [controls](../../apps/web/src/design-system/controls.tsx),
[patterns](../../apps/web/src/design-system/patterns.tsx) and
[templates](../../apps/web/src/design-system/templates.tsx) directly with
the `.js` suffix. Supply data and behavior. Never pass an appearance
prop, raw class, style, palette, arbitrary size, or data attribute to change
visual treatment. Leave catalog wrappers in the catalog.

## Actions

For a destination with a real URL use a link. For a command with visible
words use `Action`. Match the first applicable row. The visible label is
the command in sentence case, such as **Save view**. The shared [intent mapping](../../apps/web/src/design-system/controls.tsx)
owns emphasis, including disabled, hover, pressed and focus states.

| Operation | Intent | Appearance | Placement |
| --- | --- | --- | --- |
| Delete a record or revoke all sessions | `delete` | Error filled | At the object or end of its actions, then after Cancel in the confirmation |
| Save, create or update a submitted record | `save` | Primary filled | Last in form footer, `type="submit"` |
| Commit a filter draft | `apply-filters` | Primary filled | Last in filter footer |
| Explicitly authorize a non-destructive operation | `confirm` | Primary filled | Last in confirmation |
| Retry a failed read | `retry` | Primary filled | With the error |
| Abandon a draft or confirmation | `cancel` | Text | Before the primary command |
| Dismiss read-only content | `close` | Text | Header end |
| Clear the current filters or open a reset of local defaults | `reset` | Text | Before Apply or beside the explanation of scope |
| Refresh an available result | `refresh` | Text | Header end |
| Open details, a panel or chooser without navigating to a URL | `open` | Outlined | Adjacent to the object or header end |
| Other reversible utility, such as Copy or local reorder | `secondary` | Tonal | Beside its target |

Choose the intent by consequence. A **Delete** trigger opens the warning
with `aria-haspopup="dialog"` and `intent="delete"`. Only the final
confirmation may write. Use **Delete view** then **Confirm deletion** on
both clients via [SavedViewRemoval](../../apps/web/src/screens/saved-view-removal.tsx).
**Clear local preferences** starts with `reset` and ends with a destructive
**Confirm clearing**. Use **Cancel** first and focus it. For a new deletion
use **Delete** followed by the singular object name and **Confirm deletion**.
Keep existing specialized issue counts, session and Dot wording intact.

For icon-only refresh use `IconButton intent="refresh"` with an accessible
name and expose pending work via `aria-busy` and `disabled`. This preserves
the toolbar target when the result changes. A labeled refresh remains a
text action.

Default button type is `button`. Put at most one enabled primary command
in a single action group. When commands compete, keep the one that completes
the current task and move unrelated commands to `Menu` on web or `ActionSheet`
on Android. Do not change a command's intent to make it fit. Form footer
order is Cancel if needed, then Save. A single submit needs no extra cancel
when the surrounding surface already offers dismissal.

Use `IconButton` only in an established compact toolbar or repeated row with
a familiar action. Supply `aria-label` with the verb and enough object
context to identify a repeated target. Use `MaterialSymbol` from the
[local set](../../apps/web/src/design-system/symbols.tsx), size 24 for a
standalone icon and 20 beside text. The SVG is decorative. Omit an icon
for an ordinary text action or settings row. Keep existing icon slots and
the shell's `Icon` and `Glyph` adapters. A missing symbol goes into the
shared subset with source and license. Never substitute punctuation.
`TooltipButton` provides additional explanation on focus and hover. Keep
the label meaningful on its own.

`NativeButton` is internal to existing composite navigation, disclosures,
row targets and menus listed in the [inventory](screens.md). It provides
native semantics and a safe button type. Never use it to create a different
appearance for a command. New interactions go through the public components.

## Data entry and selection

| Requirement | Component | Required props and behavior |
| --- | --- | --- |
| Single editable line | `TextField` | Visible `label`, matching `type`, value and change handler. Use `hint` for constraints and `error` for current validation. The error replaces the hint. |
| Exactly one of two to four short choices | `SegmentedButton` | `label`, ordered `options` with stable values, `value` and `onChange`. Keep radio arrow keys. |
| Exactly one longer choice or five or more choices | `Radio` | One `name` and visible group legend in `FormSection`. Pass a distinct value and label to each radio. |
| Independent items or a boolean waiting for submit | `Checkbox` | One visible `label` per option. Use `trailing` only for a count. Keep the entire label clickable. |
| Immediate preference in a settings group | `SettingsSwitch` | Controlled `checked` and `onChange(boolean)`. The switch supplies On or Off. It occupies the entire row. |
| Immediate boolean inside another form | `Switch` | Use a visible label and native change handler. Do not wrap in an extra label. |
| Read-only setting | `SettingsRow` | Put a plain value directly in the row. For Environment use `<EnvironmentBadge name={value} />` as its only child. For other semantic values use the badge mapping below. |
| Setting that opens another surface | `SettingsNavigation` | Supply `title` and `onClick`. The component adds the chevron. Remember the trigger for focus return. |
| Independent quick filter | `Chip` | Set `selected` and toggle on click. Keep the name stable and expose pressed state. |
| Collection filter editor | `SelectionSheet` | Stage choices separately, supply Reset then Apply. Use the existing editor when modifying Issues. |

Supply only the label for a selectable `Chip`. Its pressed state supplies
the check mark and changes the shape. Space for the mark stays reserved.
A chip without `selected` is a command and has no check. Segments reserve
the mark and retain native radio keys. Existing web status buttons remain
independent pressed buttons with their own keyboard stops.

Allow for differences in font metrics across platforms. Leave 4 px between
Android filter choices and 8 px of horizontal padding inside the web settings
tabs. The four default choices share one row at 390 px and the four web
sections share one row at 1440 px. Let groups wrap on narrower screens and
at larger text sizes. Keep the full touch target.

Keep checkboxes, switches and navigation rows separate. A linked control
inside a row button or a second button inside a clickable label breaks focus
and activation. Native controls with specialist behavior, including the
queue's indeterminate selector, have named owners in the [screen inventory](screens.md).
A new field type needs a shared implementation and example first.

## Meaning and status

These rules take precedence over generic text rendering in **every**
slot, including read-only settings, list rows, details and dialogs.
The [settings example](templates.md#build-a-settings-screen) shows the
exact JSX for an environment value.

| Value | Component | Mapping |
| --- | --- | --- |
| Environment | `EnvironmentBadge name={environment}` | prod / production → secondary container, staging / stage → info, development / dev → dev, otherwise neutral. Keep the supplied text. |
| Project name ending in DEV or PROD | `ProjectSuffix text={suffix}` | Neutral. The project label never changes the event environment. |
| Severity | `SeverityBadge level={level}` | warn / warning → warning, error → error, fatal → solid error, other supplied levels → neutral. Omit a missing level. |
| Lifecycle | `IssueStatus label={status}` | New → info, Open → primary, Resolved → success, Regressed / Reopened → warning, Hidden and unknown → neutral. |
| Accepted Dot assignment, including a **Dot assignment** row | `DotStatus label={label}` | Dev tone with explicit Dot text. Preserve independent issue status and delivery result. |
| Service health or evidence freshness | Existing indicator and a named text summary | Include time or reason when known. Distinguish application failures from service availability. |

Use `ProgressIndicator`, `EmptyState`, `ErrorState` and `Snackbar` according
to the [state table](patterns.md#request-states). Preserve native landmark,
heading, list, table and link semantics. An existing `Navigation` wrapper
belongs to the shell. New screens never create a second rail, bottom bar or
`main`. Check the [interactive examples](../../apps/web/src/design-system/examples.tsx)
and the [tests](../../apps/web/src/design-system/controls.test.tsx) when
changing any mapping.
