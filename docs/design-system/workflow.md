# Change the interface

[Design system](../design-system.md) · [Screens](screens.md) · [Templates](templates.md) · [Components](components.md) · [Interaction patterns](patterns.md)

This is the working procedure for contributors and agents. Start with the
[product behavior](../product.md), [decision record](../decisions.md) and
the affected tests. Use only synthetic records for design work. Explicit
owner requirements take precedence. Update a superseded rule in the same
change. Keep release authority separate.

## Add a view

1. Write down who opens it, from where, the supplied title, the exact
   data and persistence scope, available commands and return target.
   Determine which operations read, change a draft, save immediately,
   require confirmation or make a remote request. Preserve the order and
   copy supplied by the requirement. Leave optional content out by default.
2. Select the first matching case below. If a screen performs multiple
   tasks, choose the operator's main task for the root. Use the existing
   shell for navigation. An incidental choice or confirmation is a separate
   overlay. Never put a full screen template inside another screen.
3. Create `apps/web/src/screens/<kebab-name>.tsx`. Export a named React
   component. Share it across clients. Bind its typed props to client data,
   callbacks and routing outside the component. Use named imports from
   `../design-system/templates.js`, `../design-system/controls.js` and
   `../design-system/patterns.js` as needed. Build the [required slots](templates.md#decision-table)
   with explicit props. Use the title as a string. Avoid wrappers around
   rows and groups. No feature CSS, class names, inline styles, visual props,
   spread props, hand-drawn icons or raw form controls.
4. Bind request states from [the state table](patterns.md#request-states).
   Implement keyboard, focus, back, return, scroll and selection behavior.
   Do not add a remote operation, persistence, route, decoration, heading
   or confirmation that the task does not require. An isolated prototype
   without an entry point stays unmounted. For a new preference within an
   existing group, add the row in place. A separate preference page opens
   from SettingsNavigation in the matching group and returns to that row.
   If a proposed destination conflicts with an existing product operation,
   resolve the intended behavior before exposing another entry.
5. Register a row in [screens.md](screens.md) with the linked owner,
   exact template, registered journey and slot and recovery rules.
   Add a focused `.test.tsx` next to the view. Add a synthetic journey or
   extend the named journey, then update [the scenario inventory](../../scripts/ui/README.md).
   Follow [the finish checklist](#finish-the-change).

### Resolve overlapping cases

| First match | Root and required children |
| --- | --- |
| Confirm the consequence of a command | `ConfirmationDialog` with object and consequence, `confirmLabel` and `onConfirm`. Mark permanent deletion or revocation `destructive`. |
| Temporary draft choice | `SelectionSheet` with choices, Reset when supported, then Apply. |
| Immediate command list on a phone | `ActionSheet` with one action per command. |
| Enter the app or recover access | `AuthenticationScreen` with explanation and one recovery action. |
| Manage preferences | `SettingsScreen` with one `SettingsSection` per named group. Use [the row rules](patterns.md#settings-and-forms). |
| Submit related fields as one record | `FormScreen` with `FormSection` for each group. Put submit in `actions`. |
| Compare aggregate counts and trends | `DashboardScreen` with `metrics` before the groups. |
| Browse comparable records | `CollectionScreen` with controls in `filters` and rows as children. |
| Inspect code or raw technical evidence as the main task | `DiagnosticScreen` with labeled code regions. |
| Inspect one object | `DetailScreen` with primary content and, only if supplied, `aside`. |

**Example** — An immediate preference for sending an alert uses
`SettingsScreen → SettingsSection → SettingsSwitch`. A read-only subscription
count after that switch uses `SettingsRow`. If the value is an environment,
use `SettingsRow` containing `EnvironmentBadge`, as in the
[executable settings example](templates.md#build-a-settings-screen). A draft list of subscriptions
that must be saved together uses checkboxes and one submit. Never infer
delivery success from a preference setting.

## Change a view

1. Find the [owner and composition](screens.md). Open its direct callers,
   corresponding client and source tests. Capture the existing screen with
   synthetic data and exercise its success, failure and cancellation paths.
   Write a regression test for the intended observable change.
2. Keep the existing root and slot order unless the task itself changes.
   For an added control, select [the semantic component](components.md) and
   insert it into the matching group. Append it after the last peer in that
   group unless the requirement specifies a position. Keep the primary
   command last. For a changed label, update the accessible name, related
   hint, tests and guide together. For removal check focus fallback, stale
   status, shortcuts, deep links, saved preferences and unused styling.
3. For an edit affecting saved view removal, change [SavedViewRemoval](../../apps/web/src/screens/saved-view-removal.tsx)
   once. Keep the two client callers responsible for the selected view and
   the actual write. Check browser-only and account scope, Cancel, Back,
   stale records and conflict recovery.
4. Keep specialized behavior inside the existing owner. Example — adding
   a filter means changing the existing web filter editor and Android
   query sheet, preserving the applied/draft boundary and return focus.
   Add the shared choice control. Do not fork the filter panel. Reconcile
   saved views, active counts, range and empty results. If the task is
   client-specific, confirm why the other client is unaffected.
5. For a visual change fix the smallest shared owner, then test all consumers.
   A request for a larger label does not justify a route-level font rule.
   Check the role, hierarchy, wrapping and actual rendered scale first.
   Follow [the finish checklist](#finish-the-change).

## Extend the system

If a required state, control or task has no documented fit, stop feature
composition at that point. Identify the missing behavior and the observable
acceptance test. Reuse an existing role or extend the smallest shared unit.
For a genuine new decision record the rationale, scope and verification in
[decisions](../decisions.md). Escalate an unresolved product choice to
the owner only when the requirement and existing contracts cannot settle it.

| Gap | Change together |
| --- | --- |
| Visual role | [Token source](../../apps/web/src/design-system/tokens.css), [foundation mapping](../design-system.md#foundations), paired contrast and reduced motion tests. Run `pnpm design:sync`. |
| Command, badge, field, feedback or icon | Shared implementation, [component rule](components.md), accessible state and tests. Map commands by intent. No public color, style, radius or density override. |
| Interaction sequence | Shared pattern, [state and focus rules](patterns.md), cancellation, failure, retry and pending tests. |
| New layout | Typed named slots and scoped CSS in the design system, [template rules](templates.md) and [structural validation](../../scripts/design/structure.mjs). |
| Necessary platform difference | [Screen inventory](screens.md) with reason, exact client and owner. Preserve semantics and add a focused regression scenario. |

For every extension add a working example in the [catalog](../../apps/web/test/design-system/main.tsx)
and ensure it stays outside production. Verify the default, disabled,
selected, busy, error, empty and long-content states that apply. Verify
existing consumers after changing a default. A new component or token
needs a real consumer or a documented catalog example. Never silence the
checks with a new exclusion or a broad selector.

## Fresh contributor exercise

Choose a new task for each change of rules. Give contributors only the
product behavior, exact copy, data and client scope. For the Expressive
exercise use an unmounted issue overview with one count and an immediate
environment choice. Then add a failure for one environment. Check count
scope, the zero state, keyboard selection, remount, error recovery and
absence of stale data. Render both stages in the matrix below.

The previous settings exercise remains useful for changes to settings rows.

1. Build an unmounted Notifications settings view shared by web and Android.
   The Issue activity group has two immediate local switches. New issues
   starts on and Regressions starts off. State resets on remount.
2. Change Regressions to Reopened issues and append a read-only Environment
   row with the value Production. Explain how to edit the saved-view deletion
   warning in both clients and handle a missing shared control.

Do not deploy the exercise. Existing Android Notifications controls have
a separate enrollment contract. Compare both stages in light and dark,
web at 1440 × 900 and Android layout at 390 × 844, then each at 320 × 640
with 200% root text. Use the same fonts and renderer. Check accessible
names, switch independence, keyboard activation, reset, target sizes and
overflow. Follow [the test protocol](../testing.md#verify-the-guide-with-a-fresh-contributor).
For the next policy change use a new task that exercises the affected rules.

## Finish the change

- [ ] Product behavior, persistence, copy, scope, commands and return path
  agree with the feature and tests. List changed guides using the
  [documentation matrix](../README.md#change-matrix).
- [ ] Run `pnpm design:check`. For new UI files also run
  `UI_BASE_SHA=$(git rev-parse origin/main) pnpm design:check` against
  the current target branch. CI passes the PR base to the same guard.
  Every new screen has a registered template and scenario. No unknown
  tokens, visual overrides, new raw controls or stale generated outputs.
- [ ] Run the [local checks](../../README.md#development) followed by
  [UI verification](../testing.md#verify-the-user-experience). Check
  full-size captures in both schemes, enlarged text, keyboard and actual
  Android behavior where applicable. Log fixture limitations explicitly.
- [ ] Update affected screen and scenario rows and refresh [README images](../../README.md#screenshots)
  if they no longer match. Inspect every changed visual reference. Include
  the evidence, documented exceptions and uncovered states in review.
- [ ] For a change to the rules, give two contributors without conversation
  history separate copies of the same repository and the same product task. Withhold the expected
  design. Compare template, component tree, behavior, pixels and checks.
  Treat any necessary visual guess as a gap. Fix the shared default or
  instructions and repeat the exercise.
- [ ] Get an independent review of the actual diff and the final fixes.
  Only release with explicit authority and follow [D16](../decisions.md#d16--share-material-3-across-both-clients).
