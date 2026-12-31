# Screen and overlay templates

[Design system](../design-system.md) · [Tokens](tokens.md) · [React templates](../../apps/web/src/design-system/templates.tsx) · [Working examples](../../apps/web/src/design-system/template-examples.tsx)

Choose a template by the operator's task. Use the same component on the web
and in the Android shell. The template owns order, spacing, surface, type and
responsive layout. The feature supplies data, callbacks and supported actions.
A standard screen needs no stylesheet, inline style, class or visual variant.

## Decision table

Every screen starts with an optional leading control or brand (`header`),
`title`, optional `description` and optional top actions. The optional
`status` slot follows. The form and authentication templates put `actions`
at the end. Use the following order after the status.

| Operator needs to | Template | Content in reading order | Example to exercise |
| --- | --- | --- | --- |
| Review totals across projects | `DashboardScreen` | `metrics` then `children` for trends and project lists | Refresh the synthetic snapshot |
| Filter comparable records | `CollectionScreen` | `filters` then `children` for a list or table | Toggle **Resolved only** to show an empty result |
| Inspect one object | `DetailScreen` | `children` for evidence then optional `aside` for context | Read the selected occurrence next to its environment |
| Review or change preferences | `SettingsScreen` | Optional `navigation` then `SettingsSection` groups | Open **Account details** and toggle **Alert on regressions** |
| Submit related fields together | `FormScreen` | One native form with `FormSection` groups and footer actions | Clear the required view name, then enter a valid one and submit |
| Read technical evidence | `DiagnosticScreen` | `children` with preformatted code or frames then optional `aside` | Scroll the stack locally at narrow widths |
| Enter the app or recover a session | `AuthenticationScreen` | Guidance or provider control then footer actions | Retry the expired example without visiting a provider |
| Prepare a selection | `SelectionSheet` | Title and Close, optional status, choices, optional footer actions | Change a draft and dismiss it before applying |
| Choose an immediate next step | `ActionSheet` | Title and Close, optional status, stacked actions, optional footer | Choose **Open view** |
| Confirm a consequential operation | `ConfirmationDialog` | Title, scope in `children`, optional status, cancel then confirm | Cancel and confirm in separate runs |

Run `pnpm dev:web:fixtures` and open `/test/design-system/#templates` on
the printed origin. **Screen template** selects one of the seven screens.
The three buttons below the example open the overlays. Each example uses
local synthetic state and resets on reload.

## Show totals

Use `DashboardScreen` for a summary, including a single count scoped to
an environment. Put read-only `DashboardMetric` elements in `metrics` in
reading order. Pass the numeric `value` and the visible `label` including
any applicable time range. The first count is the primary one. Keep zero
visible. Place a short, mutually exclusive scope choice in the first
content position using `SegmentedButton` with its label and ordered options.
The scope change is immediate. Do not duplicate its label or add a submit
action. For an initial load failure omit the missing metrics, keep the scope
choice operable and put `ErrorState` in `status`.

The Android dashboard has interactive links with specific time and project
scope. Preserve its existing buttons, navigation and loading geometry.
Use the same metric type roles. An aggregate that opens a list needs an
accessible action. A read-only count never acts as a button.

## Build a settings screen

From `apps/web/src/screens/`, import the templates directly. This example keeps the pending state local
to the preview. Bind the same props to the real preference when integrating.

```tsx
import { useState } from "react";
import { EnvironmentBadge } from "../design-system/controls.js";
import {
  SettingsScreen,
  SettingsSection,
  SettingsRow,
  SettingsSwitch,
} from "../design-system/templates.js";

export function AlertPreferences() {
  const [enabled, setEnabled] = useState(false);
  return (
    <SettingsScreen title="Settings">
      <SettingsSection title="Notifications">
        <SettingsSwitch
          title="Alert on regressions"
          description="When a resolved issue returns"
          checked={enabled}
          onChange={setEnabled}
        />
        <SettingsRow title="Environment">
          <EnvironmentBadge name="Production" />
        </SettingsRow>
      </SettingsSection>
    </SettingsScreen>
  );
}
```

- Use `SettingsRow` for a read-only value or separately labeled trailing
  control. Plain values are direct children. **Always use the corresponding
  badge for a semantic value**, including Environment, Severity, lifecycle
  and Dot. Pass the original value as the badge prop. An environment named
  Production uses exactly the row above, including the badge.
  Use `SettingsSwitch` for one boolean. Its callback receives the new boolean.
  On or Off is always visible. The accessible name stays stable.
- Use `SettingsNavigation` for one destination. Its button includes the
  description in the accessible name. Use `event.currentTarget` when the
  destination must return focus. Place extra buttons in separate rows.
- A section title names the group. A row accepts an optional decorative
  `icon`, a title and an optional description. Omit icons and descriptions
  unless the product requires them. Use the same order as the requirement. Keep links and actions outside
  switch labels and navigation buttons.

## Layout and behavior

- Keep one `main` in the shell. Each screen renders a named section and
  an `h1`. New screens always own their title. Hide any duplicate heading
  in their shell. Only existing [inventory owners](screens.md) whose
  heading is already in the shell or compact toolbar can keep
  `title={null}` with `aria-label` or `aria-labelledby`. Supply real
  refresh handlers to preserve the shell's pull gesture.
- A container at least 48 rem wide gives a third of its width to the
  settings navigation or detail and diagnostic context. Smaller containers
  stack in reading order. Form and authentication content is centered at up
  to 42 rem and 30 rem respectively. The mobile shell supplies its own
  outer padding. Preserve complete identifiers and allow code to scroll
  inside its own labeled, keyboard-focusable region.
- Group inputs in `FormSection` with a legend. `FormScreen` prevents
  navigation, keeps native constraint validation and calls `onSubmit`
  with the form event. Use `Action intent="save" type="submit"` in
  `actions`. The template supplies `FormActions` automatically. Use
  `FormActions` directly for an existing form within a settings section.
- Set `busy` while refreshing or saving. Disable the affected actions and
  provide visible progress. A busy form ignores submissions and a busy
  confirmation disables repeat confirmation. Put an explicit status or
  alert in `status`. Use `EmptyState` for successful reads with no matches
  and `ErrorState` for failed reads. Keep stale data labeled with its time.
- Mount an overlay when opened and unmount it in `onClose`. Native cancel
  and Close or Cancel only dismiss. Keep draft state separate until Apply.
  Pass the specific command in `confirmLabel` and perform it in `onConfirm`
  only. Set `destructive` on deletion and permanent revocation. Dismissal cannot retract a submitted request. Keep in-flight
  state outside a dismissible overlay and preserve the existing request-aware
  sheet for operations that must stay mounted.
- Verify both themes, narrow panels, enlarged text, keyboard focus return
  and cancellation using the [UI checks](../testing.md#verify-the-user-experience).
  Add a [template regression test](../../apps/web/src/design-system/templates.test.tsx)
  and a catalog example for any new anatomy.
