# Operating SentryBox Refined

[Design](../2026-12-13-sentrybox-refined-design.md) · [Data contract](data.md) · [Acceptance](acceptance.md) · [Delivery](delivery.md)

## 1. Start with the problem

Open **Issues** directly. Show a compact project selector, the visible scope and a labelled system status. Put **New project**, saved views, appearance and keyboard help within reach of the navigation rail. Keep the refined cube recognisable at favicon size. Supply a monochrome mark, Light and Dark variants and a README version.

Use the last valid project selection on a bare visit. With no preference, open the sole enabled project or show a project chooser for several. With no projects, offer the permitted setup path. Explicit URLs take precedence. Show a missing or disabled project by name where known and offer a deliberate switch. Never silently broaden or replace a missing selection.

Search projects by name or slug. Offer favourites, recent selections, one project, an explicit set and **All projects**. Show open counts when available with scope labelled as retained unresolved groups, including locally archived ones. Applying a changed selection starts a fresh Open list. Close without applying to abandon a draft. Keep the active scope visible even when the rail collapses. Names can truncate visually inside the rail with the full text available by keyboard, pointer and touch.

**New project** respects the existing capability flag and provisioning contract. Explain naming limits as the user types. Focus the first invalid field. Keep non-secret input on conflict. Prevent repeated submissions and reuse the supported retry identity for ambiguous results. On success distinguish the ingestion URL and DSN, keep explicit copy actions, explain the environment and offer to open the empty project. Never persist credentials in preferences, history, reports or images. Preserve the existing restricted provisioning paths. Creating a project must not enable an external delivery.

## 2. Compare issues

Use one short heading and count, one search and filter area, and a single table header with the master checkbox. Move selection actions into the same occupied area. Keep the position of the first row stable. Remove the inactive chevron. No standalone row for a count or selection instructions.

| Region | What the operator sees |
| --- | --- |
| Identity | Checkbox outside the link, severity icon and accessible text, exception type and useful message. If the title already contains the type, show it once. |
| Second line | Project slug and issue number, service and available culprit for the exact event the link opens. For example, `shop-api#41 · checkout-worker · handleWebhook`. |
| Activity | A small per-row histogram, matching event count and precise time for the active date sort. Keep numerals aligned. |
| State | Compact Resolved, New, Regressed or Archived here labels where applicable. Open is implicit on the Open list and explicit in mixed results. |

Prefer two lines for typical results. Permit a third line when it earns its space. Show complete long messages in the preview and details. Preserve the identifying part of the service and ID. Never synthesize a file location from an absent culprit. A short accessible link name includes the ID, service or unknown state, and title. Keep normal browser links, modified clicks and opening in a new tab.

**Quick look.** Hovering a title briefly or focusing it offers the same redacted summary with exception, service, release, environment, time and the first available application frame. Show an honest missing-frame state. A deliberate touch affordance offers the same information. Escape or dismissal returns to the row. The preview does not move the list, open a second workspace or steal focus. Click or Enter opens the full issue directly. No preview is required to navigate.

## 3. Narrow the search

Show Open, Resolved and All, the current time range, Filters and sort. **Archived here** is a local view of hidden open items. Offer the basic filters in a compact panel with counts. Multiple values in one dimension mean any of those values. Different dimensions must match the same event. Keep unknown values selectable. Applied criteria appear as removable chips. Collapse overflow behind a count with access to every value. Keep Clear and Show issues visible in the panel footer.

- Plain text searches existing title, message, exception type and culprit fields. Suggest explicit field values and convert accepted suggestions into chips. Support `is`, `service`, `environment`, `release`, `level` and exact issue ID. Pasting `shop-api#41` offers a scoped lookup. A pasted `service:checkout-worker level:error TypeError` must produce the same results as the equivalent controls. Preserve ordinary text such as `TypeError: Cannot read`. No expression language.
- Cover the last 15 minutes, 1, 6, 12, 24 or 48 hours, 7, 14 or 30 days, All retained and an explicit UTC interval. Show exact bounds and flag invalid input. Explain that retention can remove history early. A selected window never implies complete coverage.
- Use last matching activity descending by default. Keep oldest and newest activity, earliest and latest first appearance, most and fewest matching events and highest severity. Show First seen when sorting by first appearance. Identify filtered times as matching times. Provide the full UTC instant without requiring hover.
- Keep one applied query. Opening the panel commits pending text first. Show issues applies the edited facets to the latest committed text. Escape discards only panel edits. Clear inside the draft clears facet and time choices. Clear all outside the panel also resets text, status and sort while keeping projects. Requests from old scopes never populate the current list.
- Save, rename, open and remove named views locally. Save project scope, structured criteria, sort and time semantics. Free text can contain sensitive data. Omit it by default and disclose the omission before saving. Relative periods advance on reopen. Absolute bounds stay fixed. Do not retain a selected issue or batch targets in a view.

## 4. Work through a queue

Load the next page explicitly. Append without changing selection. Keep the count of loaded issues distinct from an authoritative total. Refresh manually or every 15, 30, 60 or 300 seconds, with Off available and 30 seconds as the initial setting. Suspend polling when hidden, offline, editing a filter, selecting targets, confirming or writing. No overlapping polls. Resume with one check. For a changed queue, show **Updates available**. Apply only on request, preserving the anchor where possible. Avoid counts of new issues unless the server proves them. Surface a stale or offline state with Retry.

| Keyboard command | Result |
| --- | --- |
| J or K | Next or previous loaded issue link within the list |
| Enter | Follow the focused link or activate the focused control |
| Space | Toggle a focused checkbox or select the focused issue row when eligible |
| / | Focus search |
| Escape | Dismiss the topmost preview, menu or dialog and restore focus |
| ? | Show the shortcut list and the option to disable single-key shortcuts |

Preserve native editing, browser shortcuts, IME composition and screen-reader navigation. Ignore global shortcuts inside editable controls and unrelated dialogs. Provide a visible equivalent for every action. Shift-click selects a contiguous range in the current loaded order. No one-key mutations.

Returning via Issues or Back restores project set, query, sort, time bounds, loaded depth, row anchor and focus. Event changes replace the detail history entry. Forward returns to the last viewed occurrence. If the anchor vanished, focus the nearest surviving row or the result heading. Never restore a destructive selection from history.

## 5. Act on a known scope

Multi-project lists support inspection and copying IDs or private links. Require **one named, validated project** before changing issues. A remembered single scope, a sole enabled project opened automatically or an unambiguous single-project URL qualifies after the current catalogue confirms that project and the heading displays it. This avoids an extra click on every visit. Never enable writes on All or a project set just because one project happens to have results. In a multi-project detail, offer **Work in this project** to narrow scope deliberately, retaining a return path. Never narrow silently on checkbox click. Copy links without search text or credentials.

Offer single and batch Resolve, Reopen, Archive here, Unarchive and permanent Delete when eligible. Preserve the existing group download and occurrence download. Keep batch export out of this iteration. Show eligible, skipped and selected counts. Select displayed affects loaded, visible rows only. A scope, sort or submitted search change, navigation or deliberate refresh clears selection and invalidates confirmations.

**Archive here** removes an unresolved group from this browser's Open view for its current generation. Explain “Hidden on this browser. Events and notifications continue.” Keep it findable in All and Archived here. Unarchive restores it. Resolution removes the local marker when observed. A new generation always surfaces. This is separate from changing lifecycle state for the team.

Show the whole-group impact before writes, including when filters only matched staging. Keep Reopen in an explicit action menu after Resolve so one gesture cannot trigger its inverse. Delete is isolated and names the project, issue count, scope of associated events and pending deliveries, and permanent effect. Cancel gets initial focus. Escape and Cancel send no writes. Show per-issue outcomes and allow reconciliation of uncertain results before reselection.

## 6. Diagnose one event

**Header.** One compact back link to Issues, the project and issue ID, exception type, full message, status, Resolve or Reopen and a More menu. Keep retained event count, First seen and Last seen in one horizontal strip where space permits. Label all-group totals separately from “48 of 143 retained events match”. Show a different occurrence message only when it adds information.

**Event selector.** Open the most recent matching event, or the exact event in a deep link. Show the selected event ID, occurred time, release, environment and service. Provide Newer, Older, First, Latest and History. In a filtered investigation, navigation follows matches by default. Let the operator explicitly compare all retained events. Label an out-of-filter selection and provide a return to matches. Show loaded counts unless an exact rank is known.

History opens at the current choice in a bounded list. Arrow keys move within the list, Enter selects and Escape closes. One history tab stop and a direct jump to stack evidence replace a sequence of per-event download buttons. Download the selected occurrence next to its identity. On selection expose the new event and stack together. Keep the active choice visible through pagination, resize and deep links. Never leave previous evidence under a new ID.

**Stack trace.** Show application frames first with function, file, line and column. Preserve frame order within each group. Expand libraries on demand. If the path would get less than 240 CSS px, put it on the next line, keep the line number with the filename and allow the full path to wrap. Render only supplied, redacted code context. With no application frames, explain what is missing and expose the available library frames or other evidence.

**Further evidence.** Put Matching logs near the stack. Preserve the query, confidence, time interval, copy feedback and configured log destination. Clearly label a fallback based on time and message. Opening an external search requires a deliberate user action. Show breadcrumbs in order with times to the second, date changes, missing timestamps and exact UTC values. Keep tags, contexts, extras, delivery and normalized JSON available on demand. Distinguish event data from issue delivery history. Surface a failed delivery even when collapsed.

**Retry delivery** remains a deliberate action for an eligible failed delivery in a writable single-project detail. Confirm the project, issue, delivery and the possibility of external automation before submitting. Focus Cancel initially. Report a successful request as queued. A queue receipt does not prove delivery. No bulk retry or automatic UI redrive.

## 7. Visual system

Use locally served Inter and JetBrains Mono with licensed files and real weights. Retain the cube motif and one consistent line-icon family. Keep neutral surfaces, subtle dividers, flat rows and 4–6 px radii. Use shadow sparingly for overlays. Reserve indigo for actions, links and focus, pale lavender for selection and graphite with a violet tint for navigation. Pair severity colours with distinct shapes and names. Avoid decorative gradients, glass, nested card borders and separate tiles for individual numbers.

| Role | Light starting point | Dark starting point |
| --- | --- | --- |
| Canvas / surface | `#F7F8FA` / `#FFFFFF` | `#13151D` / `#1B1E29` |
| Primary / secondary text | `#18212F` / `#515E73` | `#F1F2F7` / `#BBC1D3` |
| Interactive / selected surface | `#5145A6` / `#F0EFFF` | `#B7ACFF` / `#312D50` |
| Decorative divider / rail | `#E1E5EB` / `#29263D` | `#343847` / `#201E32` |

| Desktop element | CSS pixels | Desktop element | CSS pixels |
| --- | ---: | --- | ---: |
| Page title | 22–24 | Section heading | 16–18 |
| Body text | 14 | Metadata | 12–13 |
| Stack and code | 13–14 | Standard button height | 32–36 |
| Search height | 36–38 | Table header height | 36–40 |
| Standard result height | 56–64 | Within-group space | 4–8 |
| Between-group space | 16–20 | Decorative borders | 1 |

Select Light, Dark or System, initially System. Remember explicit choice and rail state locally, follow OS changes in System and avoid a wrong-theme flash. Use visible focus, hover, pressed, selected, disabled, busy and error states in both themes. Respect reduced motion. Ordinary transitions last 100–180 ms. Skeletons reserve the expected space and never obscure an actionable error.

Use a single compact density. Let the rail, toolbar, results and frame layout respond independently to available width. On wide screens give space to source and file paths, keeping prose readable. On phones use a project picker, compact issue cards, full-height filter sheet with safe footer, touch targets of at least 44 × 44 CSS px and event history on demand. No whole-page horizontal scrolling. Preserve focused controls across changes in layout. Every task remains available without hover.
