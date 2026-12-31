# Screen inventory

[Design system](../design-system.md) · [Change a view](workflow.md#change-a-view) · [Rendered journeys](../../scripts/ui/README.md)

Find the surface and open its source before editing. The table covers
every production TSX file outside the design system. The first column is
the file and owner, the second is the shared template or an existing
composition, and the third is the nearest synthetic journey in
[Issues](../../scripts/ui/issues.mjs) or [the additional journeys](../../scripts/ui/journeys.mjs).
A journey exercises a path through the feature. Use focused tests and
device checks for states outside that path. See [testing](../testing.md#verify-the-user-experience).

**Shell** owns navigation and lifecycle. **Part** is content inside a parent.
**Overlay** preserves an existing stateful native dialog, focus guard, popover
or sheet. These specialized surfaces are closed to new screen designs.
New screens use a named [template](templates.md) in `apps/web/src/screens/`.
A new screen row includes the importable source, template name, registered
journey and the exact slot and recovery behavior. Do not copy a specialized
owner's DOM or stylesheet to start a new screen.

## Web console

The public [sign-in page](../../apps/server/src/auth/login.ts) is server
HTML. `signIn` covers the initial, expired, denied and unavailable states.
Keep the inverse brand header joined to a panel with reason, guidance and a single Google
action. No protected stylesheet, script or network dependency.

| Owner | Composition | Journey | Reading order and behavior to preserve |
| --- | --- | --- | --- |
| [Client entry](../../apps/web/src/main.tsx) | `Shell` | `issues` | Load the shared theme before selecting the browser or Android entry. Keep fixture bootstrapping out of mobile builds. |
| [Browser session](../../apps/web/src/browser-main.tsx) | `Shell` | `issues` | Verify identity before content. Preserve only approved return paths and offer retry on verification failure. |
| [App](../../apps/web/src/app.tsx) | `Shell` | `consoleTools` | Skip link, session state, route and settings overlay. Preserve sign-out uncertainty and return focus. |
| [AppShell](../../apps/web/src/components/app-shell.tsx) | `Shell` | `issues` | Rail, project navigation, health, account, then main. Collapse into the compact scope selector on narrow web. Expose the current destination, preserve tooltip geometry and selected scope. |
| [IssueList](../../apps/web/src/routes/issue-list.tsx) | `CollectionScreen` | `issues` | Heading with scope, count, refresh and saved views. Put FilterBar in filters and rows in content. Keep compact rows, auto-refresh timing, selection and scroll on return. |
| [FilterBar](../../apps/web/src/components/filter-bar.tsx) | `Overlay` | `issues` | Search suggestions, lifecycle tabs, time range, Filters and sort. Status uses immediate pressed buttons and a check. Preserve keyboard selection, native date-time fields, draft and Apply. Escape restores its trigger. |
| [IssueRow](../../apps/web/src/components/issue-row.tsx) | `Part` | `issues` | Separate selection, linked issue, source, activity, count, time, copy, preview and Dot. Keep shift selection and accessible full names. |
| [Activity](../../apps/web/src/components/activity.tsx) | `Part` | `issues` | Draw 24 intervals using measured bar heights. Label count and interval and explain gaps. |
| [TimeValue](../../apps/web/src/components/time-value.tsx) | `Part` | `issues` | Show the selected clock format and expose the exact instant. |
| [IssueSelectionToolbar](../../apps/web/src/components/issue-selection-toolbar.tsx) | `Part` | `consoleTools` | Indeterminate selection, count and batch commands. Keep the final row reachable above the toolbar. |
| [IssueBatchFeedback](../../apps/web/src/components/issue-batch-feedback.tsx) | `Part` | `consoleTools` | Distinguish partial success, failed items and recovery. Keep item identities. |
| [QueueEmpty](../../apps/web/src/components/queue-empty.tsx) | `Part` | `consoleTools` | Distinguish first project, waiting for events, no matches and unavailable scopes. Offer only valid next actions. |
| [QuickLook](../../apps/web/src/components/quick-look.tsx) | `Overlay` | `consoleTools` | Read-only preview. Retain the source row and offer full investigation. |
| [IssueDetail](../../apps/web/src/routes/issue-detail.tsx) | `DetailScreen` | `issues` | Breadcrumbs and state, title, commands, totals, occurrence, then evidence. Keep read-only scope and exact selection. Back restores the list. |
| [EventDetails](../../apps/web/src/components/event-details.tsx) | `Part` | `issues` | Selected time and ID, navigation, stack, context and expandable evidence. Preserve copy, download and expired-evidence behavior. |
| [EventHistory](../../apps/web/src/components/event-history.tsx) | `Overlay` | `consoleTools` | Preserve active filters, timestamp and ID while paging. Return the chosen occurrence or restore focus on dismissal. |
| [StackTrace](../../apps/web/src/components/stack-trace.tsx) | `Part` | `issues` | Application frames, library disclosure and scrollable code. Preserve source line numbers and highlight the fault with text context. |
| [MatchingLogs](../../apps/web/src/components/matching-logs.tsx) | `Part` | `issues` | Name the correlation method and time window. Copy the displayed query with keyboard access. |
| [DownloadLink](../../apps/web/src/components/download-link.tsx) | `Part` | `issues` | Request only the selected evidence, preserve its filename and surface failure. |
| [ProjectPicker](../../apps/web/src/components/project-picker.tsx) | `Overlay` | `consoleTools` | Search, scope mode, project list, favourites and actions. Preserve draft selection, availability and return focus. |
| [CreateProjectDialog](../../apps/web/src/components/create-project-dialog.tsx) | `Overlay` | `consoleTools` | Named form, inline constraints, guarded submission, then one-time integration information. Preserve pending close protection. |
| [IntegrationGuide](../../apps/web/src/components/integration-guide.tsx) | `Part` | `consoleTools` | SDK instructions, connection information and first-event verification. Keep private connection data out of captures. |
| [SavedViews](../../apps/web/src/components/saved-views.tsx) | `FormScreen` | `consoleTools` | Named view, criteria, save and rename. Use SavedViewRemoval for deletion. Cancel returns to Delete view. Success returns to View name in the open form. Preserve conflicts. |
| [AccountMenu](../../apps/web/src/components/account-menu.tsx) | `Overlay` | `consoleTools` | Announce the visible account name. Keep menu destinations, settings and sign-out keyboard accessible. |
| [AccountSettings](../../apps/web/src/components/account-settings.tsx) | `SettingsScreen` | `consoleTools` | Settings navigation, active section and save status. Confirm clearing local preferences and revoking sessions separately. Explain the current storage scope before clearing. |
| [ShortcutHelp](../../apps/web/src/components/shortcut-help.tsx) | `Overlay` | `consoleTools` | Shortcut reference, preference and close. Avoid activating shortcuts while typing. |
| [ConfirmDeleteDialog](../../apps/web/src/components/confirm-delete-dialog.tsx) | `Overlay` | `consoleTools` | Keep explicit scope and destructive confirmation, guarded against repeats. Cancellation preserves selection. |
| [RetryDeliveryDialog](../../apps/web/src/components/retry-delivery-dialog.tsx) | `Overlay` | `issues` | Preserve current eligibility, occurrence, explicit confirmation and pending safeguards. Check retry with synthetic responses only. |
| [Console icon adapter](../../apps/web/src/components/icons.tsx) | `Part` | `issues` | Map established icon names to shared symbols. Preserve CubeMark. |

## Android

Follow the [native guide](../android.md) for startup, permission, delivery
and update states outside the embedded client. Keep status and navigation
insets, the soft keyboard and hardware Back distinct from browser behavior.

Before the embedded UI loads, [MainActivity](../../apps/mobile/android/app/src/main/java/com/sentrybox/mobile/MainActivity.kt)
owns the [unavailable or obsolete WebView branch](../../apps/mobile/android/app/src/main/res/layout/update_webview.xml). Keep the native heading and update
instruction together, vertical scrolling at enlarged sizes, and no operator
actions. Use the generated [base](../../apps/mobile/android/app/src/main/res/values/sentrybox_tokens.xml)
and [night](../../apps/mobile/android/app/src/main/res/values-night/sentrybox_tokens.xml)
resources. The OS controls the window and both system bars. Check
[device startup and appearance](../testing.md#native-startup-and-appearance)
independently of the browser journeys below.

| Owner | Composition | Journey | Reading order and behavior to preserve |
| --- | --- | --- | --- |
| [MobileStart](../../apps/web/src/mobile/start.tsx) | `Shell` | `mobileEntry` | Probe, bounded connection failure, retry and entry. Ignore obsolete responses. |
| [Entry](../../apps/web/src/mobile/entry.tsx) | `AuthenticationScreen` | `mobileEntry` | Signal mark, title, explanation, progress or single recovery action. Keep the system sign-in handoff. |
| [AccountGate](../../apps/web/src/mobile/account.tsx) | `Shell` | `mobileEntry` | Pending account check, cancel sign-in, session loss and recovery before private content. |
| [MobileShell](../../apps/web/src/mobile/shell.tsx) | `Shell` | `workspace` | Header with project or Back, refresh slot, current screen and Dashboard, Issues, Views, Settings bar. Animate only the selected indicator within its target. Dismiss the topmost overlay before leaving a destination. |
| [RefreshButton and WebButton](../../apps/web/src/mobile/refresh.tsx) | `Part` | `issues` | Mount the refresh icon and web link in the stable shell slots. Preserve busy state, web destination and accessible names. |
| [DashboardScreen](../../apps/web/src/mobile/dashboard.tsx) | `DashboardScreen` | `dashboardStates` | Scope and freshness, main all-time Open count, three equal 24-hour actions, trend, ranked issues and projects. Stack the three actions at a screen container width of 17 rem or less, or when any daily count reaches four digits. Preserve skeleton geometry, stale/error recovery and drill-down scope. |
| [Dashboard IssueCard](../../apps/web/src/mobile/issue-card.tsx) | `Part` | `workspace` | Show severity, issue, project, time and impact. Open the matching destination with a separate Dot command. |
| [IssuesScreen](../../apps/web/src/mobile/issues.tsx) | `CollectionScreen` | `issues` | Heading, refresh, filters, saved-view actions and list. Keep pull to refresh, paging and empty states. Return to the same issue or use the [row fallback](patterns.md#reading-order). |
| [IssueListCard](../../apps/web/src/mobile/issue-list-card.tsx) | `Part` | `issues` | Severity, ID, environment, age, title, service and count. Swipe reveals a command. Tapping the row opens detail. |
| [IssueFilters, TimeRange and SaveView](../../apps/web/src/mobile/issue-panels.tsx) | `Overlay` | `diagnostics` | Separate drafts and native date-time inputs. Cancel restores applied values. Preserve focus and the keyboard-safe footer. |
| [DetailScreen](../../apps/web/src/mobile/detail.tsx) | `DiagnosticScreen` | `issues` | Shell Back and title, issue identity, selected occurrence, evidence and actions. Preserve stale and read-only states. |
| [OccurrenceDetails](../../apps/web/src/mobile/detail-evidence.tsx) | `Part` | `diagnostics` | Previous and next, timestamp, environment, event ID, message and expandable evidence. Preserve long values and exact selection. |
| [MobileStackTrace](../../apps/web/src/mobile/stack-trace.tsx) | `Part` | `issues` | Application frames, library expansion, source lines and full context. Keep code scrolling local. |
| [IssueActions](../../apps/web/src/mobile/issue-actions.tsx) | `Overlay` | `issues` | Separate local hiding and server resolution. Resolve or reopen through ConfirmationDialog. Focus Cancel, then restore the command on dismissal. Guard the selected occurrence before mutation. |
| [Views](../../apps/web/src/mobile/views.tsx) | `CollectionScreen` | `workspace` | Open a saved view or use its separate options. Delete uses SavedViewRemoval. Cancel or Back restores Delete view. After success use the [row fallback](patterns.md#reading-order), ending at No saved views. |
| [Settings](../../apps/web/src/mobile/settings.tsx) | `SettingsScreen` | `workspace` | Group account and connection, device and triage preferences, available integrations and About in tonal sections. Keep identity and device scope visible. Show the Dot connection status once. Use native disclosure state to switch between the summary and the panel in the same frame. |
| [SettingTitle](../../apps/web/src/mobile/settings-row.tsx) | `Part` | `workspace` | Preserve headings and supporting copy in existing disclosure rows. New preferences use SettingsSection and the row choices in the component guide. |
| [Notifications](../../apps/web/src/mobile/notifications.tsx) | `Part` | `notifications` | Availability, permission, project and environment selection, confirmation and result. Keep pending selections local. |
| [Preview updates](../../apps/web/src/mobile/updates.tsx) | `Part` | `workspace` | Installed version, availability, check, offer and progress. Keep the download action and Later together as a group. Move the group below the version and size when the row is too narrow. Wrap within the group only when needed. Native installer approval remains separate. |
| [ProjectPicker](../../apps/web/src/mobile/project-picker.tsx) | `Overlay` | `workspace` | Mode, search, favourites, multiple choices and apply. Keep the search ref, disabled rows and whole-label target. |
| [ScopeButton and ProjectName](../../apps/web/src/mobile/project-name.tsx) | `Part` | `workspace` | Keep the count in the accessible name and preserve full names. A project name suffix is neutral text, never an environment assertion. |
| [Production matcher](../../apps/web/src/mobile/environment.tsx) | `Part` | `notifications` | Match actual environment values for selection. |
| [Drawer](../../apps/web/src/mobile/drawer.tsx) | `Overlay` | `workspace` | Open project choice in the shared mobile sheet and return to the initiating screen. |
| [Sheet](../../apps/web/src/mobile/sheet.tsx) | `Overlay` | `issues` | Native modal with one interruptible entrance, labeled header, scrollable body and reachable footer. Retain the mounted request, keyboard handling, Back priority and focus restoration. |
| [MobileDot](../../apps/web/src/mobile/dot.tsx) | `Part` | `diagnostics` | Bind the exact project, issue and occurrence to the shared Dot workflow. |
| [Glyph](../../apps/web/src/mobile/glyph.tsx) | `Part` | `workspace` | Translate shell icon names into shared symbols. |
| [SignalMark](../../apps/web/src/mobile/mark.tsx) | `Part` | `mobileEntry` | Keep the Android brand geometry and inverse color roles. |

## Shared workflows

| Owner | Composition | Journey | Reading order and behavior to preserve |
| --- | --- | --- | --- |
| [SavedViewRemoval](../../apps/web/src/screens/saved-view-removal.tsx) | `ConfirmationDialog` | `consoleTools` | Confirm deletion of the exact view in the browser or account scope. Android exercises this same overlay in workspace. Return to the trigger on cancellation. |
| [DotmailProvider](../../apps/web/src/components/dotmail-context.tsx) | `Part` | `diagnostics` | Preserve availability, refresh and active assignment state across both clients. |
| [DotmailSettings](../../apps/web/src/components/dotmail-settings.tsx) | `Part` | `workspace` | Connection, validated recipient form and immediate enablement switch. Preserve owner checks and save feedback. |
| [DotAssignment](../../apps/web/src/components/dot-assignment.tsx) | `Overlay` | `diagnostics` | Project, issue and optional multiline instructions. Preserve Yes, cancel, busy, rejection and unknown result. Do not retry on uncertain delivery. |

## Specialized layout limits

- Issue tables and history controls may use the compact 13 px role, 12 px
  labels and tighter vertical spacing. Keep the current row density, selection
  state, keyboard focus and complete accessible text. The rail, filter tools,
  project picker, code viewer and sticky bars retain their measured geometry.
- Existing contextual CSS arranges these controls. Confine density adjustments
  to their existing parent. Never introduce a per-feature theme or extend
  a selector to unrelated controls. The only inline measurements are chart
  height, tooltip position and dashboard placeholder size.
- Shared controls own action intent, badge meaning, input states, dialog focus
  and switches. New geometry, behavior or responsive treatment follows
  [the extension procedure](workflow.md#extend-the-system). Check
  [the structural guard](../../scripts/design/structure.mjs) when retiring a
  specialized control. Do not expand an allowance to silence a failing check.
