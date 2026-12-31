# Interaction patterns

[Design system](../design-system.md) · [Component choices](components.md) · [Screen inventory](screens.md)

Start with the task and actual [operator workflow](../product.md). Confirm
the read, mutation, permissions and error contract in the [specification](../specification.md).
Keep client state, server state and user intent distinct. A visual change
must preserve the meaning and number of steps of the action.

## Reading order

1. Keep one shell, one visible page heading and one active destination.
   In a new template pass the supplied title as plain text. Let the shell omit its own heading for that route. Omit optional
   slots unless the task supplies a reason for them. A leading control
   returns to the previous level. Use the existing shell's back and refresh
   slots where present. Never duplicate them.
2. Put persistent scope next to the heading. Use the exact project,
   environment and occurrence identifiers from the selected record.
   Place the current task's action at the trailing edge. Let it wrap below
   the title. Do not truncate a required action to an unexplained icon.
3. Put request feedback in `status`. Add the template's specific slots, then
   body groups in requirement order. Allow optional secondary content only
   in `aside`. It follows the main content on a narrow panel. Reuse the
   [documented breakpoints](templates.md#layout-and-behavior).
4. Restore the previous scroll position and focus to the initiating control
   on return. If the record vanished, focus the row now at that position,
   then the last remaining row, then the list or empty-state heading.
   In a persistent editor return to the first editable field. Never override
   a new focus choice made while waiting for the result.

## Request states

For each request exercise the applicable rows. A local synchronous control
does not need simulated network feedback.

| Condition | Display and announcement | Allowed actions and transition |
| --- | --- | --- |
| First read pending | Set the template's `busy` and use `ProgressIndicator label="Loading …"` in `status`. Preserve the heading. | Disable actions needing a result. Cancel only if the task supports it. |
| Refresh in progress | Keep the last consistent result, scope and timestamp. Indicate the refresh once. | Prevent simultaneous refresh. Ignore late replies from older scopes. |
| Success | Render content and clear pending feedback. | Keep the same selection unless the user changed it. |
| No records yet | `EmptyState` explains what will populate the screen. | Show the supported first step, for example connecting a project. |
| No matches | `EmptyState` says what the search or filters excluded. | Offer Clear filters. Preserve the project selection. |
| Initial failure or offline | `ErrorState` names the failed task in plain language. | Offer Retry only for a safe read. A sign-in failure follows the existing session path. |
| Stale result or partial failure | Mark old data with its time. Scope the error to the failed group. | Keep unaffected results usable. Refresh before a conflicting write. |
| Evidence expired | State that the selected occurrence is unavailable. | Permit explicit selection of another event. Never silently substitute the latest. |
| Invalid input | Put the correction beside the field. Preserve the draft. | Focus the first invalid field on submit. Do not send the request. |
| Save pending | Use `busy`, a visible status and disabled submit. | Guard both the handler and the control against repeats. |
| Confirmed save | Show the returned value. Use `Snackbar` for brief nonessential confirmation. | Restore focus and remove the draft on success. |
| Rejected or uncertain write | Preserve the user's input and show the applicable reason or uncertainty in an alert. | Reconcile before retry. Never promise undo of email or trigger an automatic resend. |

## Settings and forms

- **Immediate boolean** uses exactly one `SettingsSwitch` per preference,
  directly inside the named `SettingsSection`. Pass the title, controlled
  value and change callback. Add a description only if the requirement
  supplies text or a scope warning is essential. No Save, icon, nested
  controls, success message or additional headings for a synchronous switch.
  Use the sequence supplied by the requirement. Append a new row after the
  last row of its group unless a particular position is required.
- **Immediate mutually exclusive value** uses `SettingsRow` and one
  `SegmentedButton` with the same accessible name for up to four short
  choices. For more choices open a `SelectionSheet` from `SettingsNavigation`.
- **Changes applied together** use one `FormScreen` with `FormSection`
  groups, labeled fields and one submit. Inside a settings page keep the
  existing section, group the related fields into one form and use
  `FormActions`. Draft booleans use `Checkbox`. Enable Save for a valid
  changed draft. Keep old saved data until success. Discarding a draft
  never submits. Pressing Enter in a single-line input follows the same
  validation as the submit button.
- **Read-only value** uses `SettingsRow`. Use the value as direct text
  unless it has a [semantic badge](components.md#meaning-and-status).
  For Environment place one `EnvironmentBadge` in the row. A destination uses
  `SettingsNavigation`. Use the product's exact persistence scope in copy.
  See [preferences](../product.md) before choosing browser, device or account.
  Keep native permission, subscription and confirmation steps independent.

## Lists, filtering and evidence

Status on Web applies immediately. Environment choices in the Android
filter sheet change only its draft. On dismissal cancel the visual effect
and return focus to the invoker or its documented fallback. Keep one
mounted panel. Never delay a command to allow a transition to finish.

Use `CollectionScreen` for comparable results. In `filters` put search,
lifecycle, time range, Filters and sort in that order, omitting unused
items. Keep temporary filter choices separate until Apply. Reset clears
the draft. Escape, Back or Close discards it. Clearly identify applied
choices and retained scope. Preserve the existing URL and saved-view
semantics. A row target opens its record. Checkbox selection, copy, preview,
Dot and overflow are separate targets. Swiping only reveals an action.

Keep the desktop table for scanning and the Android list for touch. Preserve
selection and visible counts, including failed items after partial actions.
For a detail view keep lifecycle, action availability, occurrence selector
and matching evidence together. Code uses a labeled scrollable `pre` with
`code`. Put application frames first, then expandable library frames and
context. Never treat a highlighted frame as a diagnosis.

## Overlays and focus

| Task | Surface | Opening and exit |
| --- | --- | --- |
| Small list of web commands | `Menu` | Tab through controls. Escape returns to the disclosure. |
| Draft a choice before applying | `SelectionSheet` | Open on the current value. Apply commits, Close discards. |
| Pick one phone command | `ActionSheet` | Select once, or close and return to the same record. |
| Review read-only details in place | `Dialog` | The heading names the object. Close returns focus. |
| Remove or explicitly confirm | `ConfirmationDialog` | Name the object and consequence, focus Cancel first. Set `destructive` for deletion or permanent revocation. |
| An existing native or pending flow | Its named owner in the [inventory](screens.md) | Preserve request lifetime, failure recovery, focus guard, Escape and Android Back. |

Open one modal layer at a time unless the product requires confirmation over
a draft or action sheet. In that case dismiss the top layer first and
return focus to its trigger in the parent. A busy dismissal cannot
cancel a submitted operation. Keep its state mounted in the parent. Never
resolve, delete, send or save on dismissal, pointer movement, timeout or
focus loss. Verify focus restoration after Cancel, Escape, Android Back
and successful completion. In a confirmation, put the consequence and scope
before any long name. The title and both actions stay visible at 320 × 640
with 200% text. Shift+Tab from Cancel reaches the message for keyboard
scrolling. Check tap areas on the actual scrollable surface.

## Copy and accessibility

Use English sentence case, concise verbs, the operator's object name and
one recovery instruction when needed. Preserve provider wording, identifiers
and the exact [Dot confirmation](../product.md#confirm-one-issue).
Visible labels must occur in accessible names. Keep a switch's name stable
while its state changes. Use real buttons, links, inputs, labels, legends
and headings through the shared controls. A focusable control remains visible
above sheets, sticky bars, keyboard and safe areas. Include the same commands
for keyboard users as for touch. The shared Android sheet checks the
focused field on resize. When the keyboard stays open through rotation,
scroll a clipped field into view without changing focus or its draft.
Allow the whole sheet to scroll when its header and actions cannot fit. Test both schemes, keyboard-only navigation,
long text, 200% text and reduced motion in the [UI matrix](../testing.md#verify-the-user-experience).
