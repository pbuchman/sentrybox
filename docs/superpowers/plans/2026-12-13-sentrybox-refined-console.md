# SentryBox Refined Operator Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let operators distinguish similar errors on the first screen and reach reliable evidence in one click on laptop or phone.

**Architecture:** Keep one React app with a URL-backed applied query, locally scoped preferences, one bounded queue and one issue detail. Pair the real client and fixture at the API boundary, cancel superseded reads and gate writes across route changes.

**Tech Stack:** React 19, TypeScript, Vite, local CSS and fonts, Vitest, Testing Library and Playwright Chromium.

**Spec:** [Approved design](../specs/2026-12-13-sentrybox-refined-design.md) · [Interface](../specs/2026-12-13-sentrybox-refined/interface.md) · [Data contract](../specs/2026-12-13-sentrybox-refined/data.md) · [Acceptance](../specs/2026-12-13-sentrybox-refined/acceptance.md) · [Delivery](../specs/2026-12-13-sentrybox-refined/delivery.md) · [Execution order](2026-12-13-sentrybox-refined.md)

## Global Constraints

- Use the approved design at `249b66a317e4a09c33955ed5768b8107c72537ff` and the [shared constraints](2026-12-13-sentrybox-refined.md#shared-constraints). Dot coordinates assignments. Use executing-plans within each assigned thread. No undeclared nested workers.
- Node.js 22.23.2 and pnpm 10.29.3 for development. Keep the pinned shipping runtime separate. Synthetic data only for writes and evidence.
- Use the English SentryBox identity, familiar Sentry task order, restrained graphite and violet rail, indigo actions, neutral surfaces and one compact density. No decorative dashboard or second detail workspace.
- Preserve current native and Sentry-shaped links, private evidence, accessibility, provisioning capability, local read-only mode and delivery safeguards. No remote font, search or tracking calls.
- Only one live-validated enabled project can modify issues. Multi-project is inspection and copying only. Maximum three concurrent issue writes per browser tab. No automatic replay. Store no payloads, credentials or batch selections.
- Use the [acceptance register](../specs/2026-12-13-sentrybox-refined/acceptance.md#regression-register) for exact widths, inputs and targets in every named scenario. Test both themes. Browser automation complements the independent Chrome walkthrough.

## Review Focus

- **BR1** A corrupt store or disabled persistence never claims a successful save. Demo and live settings stay separate. A shared browser profile is explicitly identified as shared.
- **BR2** A stale catalogue and one remaining result in All cannot authorize a write.
- **BR3** An approaching time boundary signals a changed set without disturbing the current investigation. A rotating cursor alone stays quiet.
- **BR4** A late payload cannot appear below a newer selected ID, even after rotation, reload or Back.
- **BR5** A lost or stale mutation response never makes a second attempt automatic. Pending work from a previous scope cannot alter the current UI.

---

## Shared UI types and test conventions

Use the [interface specification](../specs/2026-12-13-sentrybox-refined/interface.md) for all copy, sizes, palettes and interaction states. Keep React components responsive to their own available space. Desktop target sizes in CSS px are 22–24 title, 16–18 heading, 14 body, 12–13 metadata, 13–14 code, 32–36 button, 36–38 search, 36–40 table header, 56–64 typical row and 4–6 radius. Use 4–8 within and 16–20 between groups. Reserve 1 px dividers and shadows for separation where needed. On phones provide 44 × 44 minimum touch targets. No page overflow. Show visible focus, hover, pressed, busy, error, disabled and selected states with non-colour cues. Use 100–180 ms transitions and respect reduced motion.

Keep each exported type in its producing file. React prop names refer to the displayed inputs and callbacks in each task. Reuse typed primitives from the current API. The following definitions decide shared state boundaries.

| Owner | Shape |
| --- | --- |
| B1 | `Source = "live" \| "fixture"`, `Refresh = 0 \| 15 \| 30 \| 60 \| 300`. `Preferences` v1 stores theme (system/light/dark), rail expansion, shortcuts enabled, refresh, favourite/recent slugs, last scope, named views and archive keys. Default to System, shortcuts on, 30 seconds, no scope and empty collections. Limit persistence to these fields. |
| B3 | `Scope` discriminates single with one slug, set with an ordered list and all. `ScopeState` carries the resolved scope or null, current catalogue entries, a read-only or error reason and the validated enabled owner or null. A failed refresh or ambiguous route cannot produce an owner. |
| B5 | `URLSearchParams` contains the applied browser state. Translate status All to omission and Archived here to unresolved with a local filter. Strip navigation and local keys for API reads. A saved view contains a name and canonical project, predicate, window and sort parameters, plus text only when allowed. |
| B6 | `LocalView = "open" \| "resolved" \| "all" \| "archived"`. `Queue` carries applied parameters, first-page revision, effective bounds, server time, ordered loaded rows, visible rows, facets, cursor, load state, errors and `loadMore(): Promise<void>`, `refresh(): Promise<void>`. Define `ReturnPoint` here in `use-issue-page.ts` and import it in B8. Its fields are `asOf: string` and numeric `depth, id, index, offset`. |
| B9 | `OccurrenceState` contains loading/error status, the validated `HistoryPage` or null, selected `EventDetail` or null, mode, selection callback and `page(direction: "older" \| "newer"): Promise<void>`. An unavailable selection cannot display previous evidence. |

Use the existing test factories and Testing Library. Give tests fresh browser storage, restore timers and mocks, and fix time at the A seed clock. In excerpts `ui` denotes test-local actions on a rendered App or intercepted browser, with deferred responses and observable URL, network and DOM assertions. Define each helper in its named test file or the B6 browser seed module. Avoid accessing React internals. Use Playwright's configured synthetic app on port 4173 with intercepted routes and the built-in demo on 4174. Never redirect tests to a shared server. Disable trace, video and screenshots for credential steps even on failure. C2 checks the genuine packaged application separately.

Apply changes to contracts and their test doubles together. Keep the existing operable routes during the transition. Where a new feature depends on a later task, keep it unavailable until guarded end to end. Only a complete, integrated and reviewed build may reach the isolated preview.

### Visual targets for the first pass

Use these as starting dimensions. The acceptance measurements decide whether the result works.

- On a laptop start with a 52 px icon rail expanding to roughly 208 px, a 16–20 px content inset and a flat workspace. Keep the scope beside the heading when the rail collapses. Preserve room for distinguishing source text. Let the title column grow before stretching charts or buttons.
- Aim for a 40 px heading area, 36 px control strip, at most one 28 px chip line and 38 px table header. Leave vertical gaps for focus rings. Start the normal row at 60 px. Use tabular numbers, restrained 24-bin bars and a quiet second line. Reserve the strongest contrast for the exception, the failing function and actionable controls. Never obscure a differing service with identical truncation.
- Place the first application frame directly under the selected event strip. Let long filenames wrap as a group when the available width changes. Align line numbers with the file, keep code readable on wide monitors, and spend extra space on evidence. Give empty, error and busy states the same visual hierarchy as normal results. Skeletons reserve the final dimensions and give way to a recovery action on failure.
- On narrow screens retain project ID, service, message, activity and time in compact cards. Move secondary commands into labelled menus. Use a full-height sheet with a safe-area footer for filters and on-demand history. Keep control identity and focus stable through resize. No action may depend on hover.

## File map

Paths are relative to the repository root. The test files belong to the same task as the production files. Respect the shared-file order in the execution index.

### B1 Appearance and preferences

- Create `apps/web/src/preferences.ts`, `apps/web/public/fonts/Inter-Variable.woff2`, `apps/web/public/fonts/Inter-OFL.txt`.
- Modify `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/app.tsx`, `apps/web/src/components/icons.tsx`, `apps/web/src/components/app-shell.tsx`, `apps/web/src/styles/tokens.css`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/preferences.test.ts`, `apps/web/src/main.test.tsx`, `apps/web/e2e/appearance.spec.ts`, `test/container/runtime-contract.test.mjs`.

### B2 Operator client and demo

- Create `apps/web/src/api/operator-contract.ts`, `apps/web/src/api/fixture-operator.ts`.
- Modify `apps/web/src/api/client.ts`, `apps/web/src/api/fixture-api.ts`.
- Test `apps/web/src/api/fixture-api.test.ts`, `apps/web/src/api/client.test.ts`, `apps/web/src/routes/issue-detail.test.tsx`, `apps/web/src/routes/issue-list.test.tsx`, `apps/web/src/routes/issue-batch.test.tsx`, `apps/web/src/main.test.tsx`, `apps/web/e2e/fixture-flow.spec.ts`.

### B3 Project scope and navigation

- Create `apps/web/src/project-scope.ts`, `apps/web/src/components/project-picker.tsx`.
- Modify `apps/web/src/app.tsx`, `apps/web/src/use-project-catalogue.ts`, `apps/web/src/components/app-shell.tsx`, `apps/web/src/routes/issue-list.tsx`, `apps/web/src/routes/issue-detail.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/project-scope.test.ts`, `apps/web/src/use-project-catalogue.test.ts`, `apps/web/src/routes/issue-list.test.tsx`, `apps/web/src/routes/issue-detail.test.tsx`, `apps/web/e2e/operator-flow.spec.ts`.

### B4 Project creation feedback

- Modify `apps/web/src/api/project-contract.ts`, `apps/web/src/components/create-project-dialog.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/api/project-contract.test.ts`, `apps/web/e2e/project-provision.spec.ts`.

### B5 Search and applied filters

- Create `apps/web/src/issue-query.ts`, `apps/web/src/components/saved-views.tsx`.
- Modify `apps/web/src/app.tsx`, `apps/web/src/components/filter-bar.tsx`, `apps/web/src/routes/issue-list.tsx`, `apps/web/src/issue-sort.ts`, `apps/web/src/preferences.ts`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/routes/issue-list.test.tsx`, `apps/web/src/issue-query.test.ts`, `apps/web/e2e/refined-filters.spec.ts`.

### B6 Paged queue and local archive

- Create `apps/web/src/use-issue-page.ts`, `apps/web/src/local-archive.ts`, `apps/web/e2e/refined-seed.ts`.
- Modify `apps/web/src/routes/issue-list.tsx`, `apps/web/src/preferences.ts`, `apps/web/src/components/filter-bar.tsx`, `apps/web/src/components/issue-selection-toolbar.tsx`.
- Test `apps/web/src/routes/issue-list.test.tsx`, `apps/web/src/local-archive.test.ts`, `apps/web/e2e/operator-flow.spec.ts`, `apps/web/e2e/fixture-flow.spec.ts`, `apps/web/e2e/refined-filters.spec.ts`.

### B7 Compact rows and quick look

- Create `apps/web/src/components/quick-look.tsx`, `apps/web/src/components/activity.tsx`.
- Modify `apps/web/src/components/issue-row.tsx`, `apps/web/src/components/time-value.tsx`, `apps/web/src/components/issue-selection-toolbar.tsx`, `apps/web/src/routes/issue-list.tsx`, `apps/web/src/components/app-shell.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/e2e/refined-rows.spec.ts`, `apps/web/e2e/operator-flow.spec.ts`, `apps/web/e2e/fixture-flow.spec.ts`, `apps/web/src/routes/issue-list.test.tsx`, `apps/web/src/routes/issue-batch.test.tsx`.

### B8 Refresh and return navigation

- Create `apps/web/src/use-queue-refresh.ts`, `apps/web/src/return-point.ts`, `apps/web/src/components/shortcut-help.tsx`.
- Modify `apps/web/src/app.tsx`, `apps/web/src/use-issue-page.ts`, `apps/web/src/routes/issue-list.tsx`, `apps/web/src/routes/issue-detail.tsx`, `apps/web/src/components/app-shell.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/routes/issue-list.test.tsx`, `apps/web/e2e/refined-navigation.spec.ts`.

### B9 Selected occurrence and history

- Create `apps/web/src/use-occurrence.ts`, `apps/web/src/components/event-history.tsx`.
- Modify `apps/web/src/app.tsx`, `apps/web/src/routes/issue-detail.tsx`, `apps/web/src/components/event-details.tsx`, `apps/web/src/components/download-link.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/routes/issue-detail.test.tsx`, `apps/web/e2e/refined-history.spec.ts`, `apps/web/e2e/operator-flow.spec.ts`, `apps/web/e2e/fixture-flow.spec.ts`.

### B10 Evidence and frame layout

- Create `apps/web/src/components/stack-trace.tsx`, `apps/web/src/components/matching-logs.tsx`.
- Modify `apps/web/src/routes/issue-detail.tsx`, `apps/web/src/components/event-details.tsx`, `apps/web/src/components/time-value.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/e2e/refined-evidence.spec.ts`, `apps/web/src/routes/issue-detail.test.tsx`, `apps/web/e2e/packaged-smoke.mjs`, `apps/web/e2e/standalone.integration.mjs`.

### B11 Guarded issue actions

- Modify `apps/web/src/api/client.ts`, `apps/web/src/api/fixture-api.ts`, `apps/web/src/batch-issues.ts`, `apps/web/src/use-batch-gate.ts`, `apps/web/src/app.tsx`, `apps/web/src/components/issue-selection-toolbar.tsx`, `apps/web/src/components/confirm-delete-dialog.tsx`, `apps/web/src/components/issue-batch-feedback.tsx`, `apps/web/src/components/issue-row.tsx`, `apps/web/src/routes/issue-list.tsx`, `apps/web/src/routes/issue-detail.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/batch-issues.test.ts`, `apps/web/src/api/client.test.ts`, `apps/web/src/api/fixture-api.test.ts`, `apps/web/src/routes/issue-batch.test.tsx`, `apps/web/src/routes/issue-detail.test.tsx`, `apps/web/src/routes/issue-list.test.tsx`, `apps/web/e2e/fixture-flow.spec.ts`, `apps/web/e2e/operator-flow.spec.ts`, `apps/web/e2e/refined-actions.spec.ts`.

### B12 Delivery retry confirmation

- Create `apps/web/src/components/retry-delivery-dialog.tsx`.
- Modify `apps/web/src/api/client.ts`, `apps/web/src/api/fixture-api.ts`, `apps/web/src/routes/issue-detail.tsx`, `apps/web/src/components/event-details.tsx`, `apps/web/src/styles/app.css`.
- Test `apps/web/src/routes/issue-detail.test.tsx`, `apps/web/src/api/client.test.ts`, `apps/web/src/api/fixture-api.test.ts`, `apps/web/e2e/refined-actions.spec.ts`.

## Work packages

### Task B1 — Appearance and preferences

**Files:** [B1 file map](#b1-appearance-and-preferences).

**Interfaces:**
- Consumes: `App`, `apiForEnvironment`, `VITE_SENTRYBOX_FIXTURES` and the existing packaged font checks.
- Produces: `readPreferences(source: Source): Preferences`, `savePreferences(source: Source, prefs: Preferences): boolean`, `clearPreferences(source: Source): boolean` in `preferences.ts`. `CubeMark({variant}: {variant: "light" | "dark" | "mono"}): ReactElement` in `icons.tsx`.

- [ ] **Step 1: Write the failing test** — Start with an empty origin, store corruption, unavailable storage and separate demo and real preferences (BR1). Test OS changes, explicit override on reload, blocked persistence and zero remote font calls.

```ts
it("keeps theme choices per source and reports a failed save", () => {
  expect(readPreferences("live").theme).toBe("system")
  expect(savePreferences("fixture",{...defaults,theme:"dark"})).toBe(true)
  expect(readPreferences("live").theme).toBe("system")
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(() => { throw Error() })
  expect(savePreferences("live",defaults)).toBe(false)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/preferences.test.ts`. Expect the preference module is missing.
- [ ] **Step 3: Implement** — Validate a versioned allowlist. Fall back to in-memory state and show any persistence failure. Put appearance, clear-local-state with shared-profile warning, and rail toggles in the shell. Read the correct source before first paint, fall back to OS CSS, and test that initial theme before React mounts. Keep both startup paths consistent.
- [ ] **Step 4: Integrate** — Use local licensed Inter variable Latin including Polish glyphs with its matching OFL and provenance, and real JetBrains Mono weights. Retain the existing licensed files checked by CI. Declare the spec palette and spacing as tokens. Use one line-icon family, cube variants and a trusted SVG favicon data URI in index.html. Verify the packaged icon and fonts without broadening the static server. Check both themes, reduced motion and keyboard contrast.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/preferences.test.ts` and `pnpm --filter @sentrybox/web test`, `pnpm test:ops` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/appearance.spec.ts`. Expect clean reload, visible controls, correct licensed assets and no first-paint theme swap.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B1 files and `Set compact appearance tokens and persist local choices per source`. Record the commit and evidence for independent review.

### Task B2 — Operator client and demo

**Files:** [B2 file map](#b2-operator-client-and-demo).

**Interfaces:**
- Consumes: [A wire vocabulary](2026-12-13-sentrybox-refined-api.md#wire-vocabulary-for-a-and-b), current `createApiClient`, `createFixtureApi` and typed mocks.
- Produces: Add to `OperatorApi` the methods `operatorIssues(p: URLSearchParams, signal: AbortSignal): Promise<IssuePage>`, `operatorHistory(id: number, p: URLSearchParams, signal: AbortSignal): Promise<HistoryPage>` and `projectCounts(signal: AbortSignal): Promise<Record<string, number>>`. Export the validated response types from `operator-contract.ts`.

- [ ] **Step 1: Write the failing test** — Test the same contract against fixture responses and serialized A6 samples. Reject wrong versions, redirects, empty event IDs, an invalid validator, wrong project, wrong bin count, bad history identity and malformed counts. Test the default demo with no time filter.

```ts
it("pairs staging with the right demo event", async () => {
  const p = new URLSearchParams("project=intexuraos&environment=staging")
  const page = await createFixtureApi().operatorIssues(p,signal)
  const r = page.items.find(x => x.id === 41)!
  expect([r.matchingCount,r.occurrenceCount]).toEqual([48,143])
  expect([r.matchingEventId,r.source.service]).toEqual(["fixture-41-1","worker-service"])
  expect(r.bins).toHaveLength(24)
  expect(r.bins.reduce((n,x) => n+x,0)).toBe(48)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/api/fixture-api.test.ts`. Expect the client lacks the three reads.
- [ ] **Step 3: Implement** — Use same-origin requests, no-store, abort signals and strict response validation. Surface incompatibility with a retry path, never retry using looser reads. Keep listProjects strict and leave createReadOnlyApi mutation blocking intact. Model the same scopes, filters, sorts, histogram, clock, facets, history and validators against the fixture's current in-memory issues.
- [ ] **Step 4: Integrate** — Preserve IDs 41, 42, 44 and their known evidence. Add a second identically titled TypeError in IntexuraOS, #45 from `checkout-worker`, beside #41 from `whatsapp-service`. Include a distinct application function for #45. Use stable IDs as test selectors. Update role names, counts and tests that assumed a unique title. For the demo only, use the fixed reference clock `2026-07-30T12:00:00.000Z` for server time, relative ranges, charts and displayed ages, with an explicit demo clock label. Inject the clock for polling tests. Assert #41 has 143 events in its 30-day chart even when the real date changes. Keep the 13-row matrix in a separate deterministic seed for browser tests. Document the fixture service difference from A3 in the tests. Update existing typed test doubles in this task and compare real A6 responses before integration.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/api/fixture-api.test.ts` and `pnpm --filter @sentrybox/web typecheck && pnpm --filter @sentrybox/web test`. Expect the reads agree on known facts and fail safely for incompatible data.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B2 files and `Add versioned operator reads to the browser and fixture`. Record the commit and evidence for independent review.

### Task B3 — Project scope and navigation

**Files:** [B3 file map](#b3-project-scope-and-navigation).

**Interfaces:**
- Consumes: B1 preferences, B2 projectCounts, `ProjectEntry`, `ProjectNavigation`, `useProjectCatalogue(api)` and App routing.
- Produces: `resolveScope(params: URLSearchParams, items: readonly ProjectEntry[] | null, last: Scope | null): ScopeState` and `canAct(scope: ScopeState, owner: Project, settled: boolean, readOnly: boolean): boolean` in `project-scope.ts`. `ProjectPicker({navigation, scope, apply}: PickerProps): ReactElement` publishes an explicit `Scope`.

- [ ] **Step 1: Write the failing test** — Exercise remembered, sole, explicit, disabled, stale, unavailable, missing, ambiguous, unscoped deep-link and set contexts even when only one result remains (BR2). Change the catalogue with selection and confirmation active.

```ts
it("never authorizes through a duplicate project parameter", () => {
  const q = new URLSearchParams("project=a&project=b")
  expect(canAct(resolveScope(q,items,null),a,true,false)).toBe(false)
  expect(canAct(resolveScope(new URLSearchParams("project=a"),items,null),a,true,false)).toBe(true)
  expect(canAct(resolveScope(new URLSearchParams("scope=all"),items,null),a,true,false)).toBe(false)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/project-scope.test.ts`. Expect scope is inferred from a single string.
- [ ] **Step 3: Implement** — Prefer explicit URL and validate all slugs. Read the first valid ambiguous legacy entry in a labelled read-only state. Require reselect on invalid, absent or unscoped ownership. Bare visits restore valid preferences, then sole enabled entry if no preference, otherwise chooser or setup. Check current availability, visible identity, owner ID and slug at every action. Cancel confirmations and selections on a conflicting catalogue update.
- [ ] **Step 4: Integrate** — Build the searchable rail and phone chooser with recent and favourite entries. Keep the active scope and system status visible when collapsed. Fetch independent counts on open, invalidate on write, keep unknown distinct from zero. Apply a changed scope to a clean Open list. Discard unapplied changes. Preserve ambiguous URL state before the old canonicalizeProject can discard repeated values. For set and All use B2 operatorIssues, then share the single loader in B6. Work in this project deliberately narrows a validated detail with a return path. Constrain hit areas inside the rail.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/project-scope.test.ts` and `pnpm --filter @sentrybox/web test`. Expect only enabled, visibly identified single owners can act. A stale snapshot never restores access.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B3 files and `Resolve project scope explicitly and isolate the navigation rail`. Record the commit and evidence for independent review.

### Task B4 — Project creation feedback

**Files:** [B4 file map](#b4-project-creation-feedback).

**Interfaces:**
- Consumes: `canonicalProjectForm(slug: string, rawName: string): ProjectForm | null`, projectReceipt, createProject, capability flag and B3 picker.
- Produces: `projectFormErrors(slug: string, rawName: string): Partial<Record<"slug" | "name", string>>` in `project-contract.ts`. Preserve the existing creation and receipt contracts.

- [ ] **Step 1: Write the failing test** — Test U07 including 0, 1, 100, 101 code points, leading/trailing spaces, combining marks, Polish and non-BMP letters, controls, invalid slug and first-invalid focus. Simulate conflict, cancellation and lost response without recording secrets.

```ts
it("counts normalized Unicode code points", () => {
  expect(projectFormErrors("shop-api","  "+"𐐀".repeat(100)+"  ")).toEqual({})
  expect(projectFormErrors("shop-api","𐐀".repeat(101)).name).toBeTruthy()
  expect(canonicalProjectForm("shop-api"," Z\u0307 ")?.name).toBe("Ż")
  expect(projectFormErrors("A_bad","\u0000").slug).toBeTruthy()
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/api/project-contract.test.ts`. Expect field-specific feedback is missing.
- [ ] **Step 3: Implement** — Share trimmed NFC name validation (1–100 Unicode code points, no controls or lone surrogates) and slug rule `^[a-z][a-z0-9-]{0,62}$` with canonicalProjectForm. Keep the first error in view through resize. Disable repeat submit and reuse the supported operation identity for the same uncertain input. Keep non-secret fields on conflict.
- [ ] **Step 4: Integrate** — Render distinct environment, ingestion URL, DSN and deliberate copy controls. Clear sensitive state on close, page exit or capability loss. Exclude credentials from preferences, history, traces and images. Offer the new empty project after catalogue validation. Never enable external delivery.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/api/project-contract.test.ts` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/project-provision.spec.ts --trace=off`. Expect field and receipt checks pass across desktop, phone and rotation with no credential artifacts.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B4 files and `Explain project input rules and preserve safe creation retries`. Record the commit and evidence for independent review.

### Task B5 — Search and applied filters

**Files:** [B5 file map](#b5-search-and-applied-filters).

**Interfaces:**
- Consumes: B1 local storage, B3 scope and the seven values in `ISSUE_SORT_OPTIONS`. Use the A1 query vocabulary.
- Produces: `parseSearch(text: string, applied: URLSearchParams): SearchResult` and `operatorParams(applied: URLSearchParams, asOf?: string): URLSearchParams` in `issue-query.ts`. `SearchResult` is `{ok:true, params:URLSearchParams}` or `{ok:false, message:string}`. `SavedViews({applied, open}: ViewsProps): ReactElement` receives a validated URL and a navigation callback.

- [ ] **Step 1: Write the failing test** — Test F02, F03, V04 and V06 with controlled timers and deliberately late promises. Repeat a one-hit search, Enter, Escape, chip removal, Clear and Clear all. Test text, quoted tokens, reserved null values, unknown keys, conflicting statuses, invalid dates, old from-only or to-only URLs, saved views and storage failure. Assert `service:checkout-worker level:error TypeError` produces exactly the same IDs as the controls. Preserve `TypeError: Cannot read` as plain text.

```ts
it.each([0,300,349,351,600])("preserves zero matches at %i ms", async ms => {
  await ui.typeAndOpenFilters("absent-needle",ms)
  await ui.applyRange("30d")
  expect(ui.query()).toBe("absent-needle")
  expect(new URLSearchParams(location.search).get("query")).toBe("absent-needle")
  expect(ui.issueIds()).toEqual([])
})
it.each([70,400])("cancels the old project at %i ms", async ms => {
  await ui.typeThenSwitch("absent-needle",ms,"b")
  await ui.advance(700)
  expect(ui.issueIds()).toEqual([onlyB])
  expect(ui.requestsFor("b").some(q => q.has("query"))).toBe(false)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-list.test.tsx`. Expect pending input is dropped or sent in another scope.
- [ ] **Step 3: Implement** — Own one applied URL and a separate pending text and panel draft. On 350 ms, Enter or panel open, commit valid pending text once. Apply edited facets to the latest committed text. Invalidate old timers and request epochs on navigation. Avoid remounting an open draft on URL normalization. Cancel only draft edits on Escape. Clear inside resets facets and time. Clear all outside keeps only projects and Open defaults.
- [ ] **Step 4: Integrate** — Parse completed `is`, `service`, `environment`, `release`, `level` and `issue` tokens including quotes. Preserve one-sided legacy UTC bounds until explicitly changed. Keep A1's internal legacy discriminator off the wire. Support open/unresolved, resolved, all, a positive ID and a scoped slug#ID suggestion with explicit switch. Leave unrecognized syntax literal. Suspend writes on invalid recognized tokens or >1,024 characters. Add counts, suggestions, removable chips, overflow access, all A windows and exact UTC endpoints, labelled retention, sort direction and a scrollable panel with pinned accessible footer. Save, rename, delete and open scoped local views. Omit text with prior disclosure unless explicitly included. Recompute relative times only. Use the B2 fixture in component tests and mock its operator responses on the intercepted browser page. Run the full timing scenarios with the integrated B6 loader.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-list.test.tsx` and `pnpm --filter @sentrybox/web test`. Expect times on either side of debounce produce the same applied text and IDs. Edited views contain no event or selection state.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B5 files and `Keep one applied search across timing and project changes`. Record the commit and evidence for independent review.

### Task B6 — Paged queue and local archive

**Files:** [B6 file map](#b6-paged-queue-and-local-archive).

**Interfaces:**
- Consumes: B2 operatorIssues, B3 scope, B5 operatorParams and B1 preferences.
- Produces: `useIssuePage(api: OperatorApi, applied: URLSearchParams, restore?: ReturnPoint): Queue` in `use-issue-page.ts`. `archiveKey(row: OperatorRow): string` and `visibleRows(rows: readonly OperatorRow[], archived: ReadonlySet<string>, view: LocalView): readonly OperatorRow[]` in `local-archive.ts`.

- [ ] **Step 1: Write the failing test** — Simulate 101 groups, a repeated ID after an arrival, wrong cursors, all loaded rows locally hidden, a failed store and a later generation. Compare all seven first-page orders to seed facts. Distinguish all U06 states.

```ts
it("keeps a local marker scoped to identity and generation", () => {
  const hidden = new Set([archiveKey(row)])
  expect(visibleRows([row],hidden,"open")).toHaveLength(0)
  expect(visibleRows([row],hidden,"archived")).toEqual([row])
  expect(visibleRows([row],hidden,"all")).toEqual([row])
  const next = {...row,generation:row.generation+1}
  expect(visibleRows([next],hidden,"open")).toEqual([next])
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-list.test.tsx`. Expect the old loader fetches every page for non-default order or hidden groups reappear incorrectly.
- [ ] **Step 3: Implement** — Replace listForSort and local resorting with one bounded B2 page per request. Preserve asOf, abort old epochs, append without selection changes, detect duplicate IDs and invalid cursors, and show Restart or Updates available. Keep counts of loaded, visible and hidden separate. Use one test fixture builder for the exact 13-row, eight-filter and large cases on intercepted test routes.
- [ ] **Step 4: Integrate** — Restrict local actions to eligible explicit targets in one project. Key by source, slug, ID, createdAt and generation. Hide only marked unresolved rows in Open. Remove markers on observed resolution, generation or identity change, Unarchive or confirmed deletion. Keep Load more reachable on fully hidden pages. Explain “Hidden on this browser. Events and notifications continue.” Report storage failure. Distinguish no projects, no retained evidence, resolved only, no matches, locally hidden and unavailable. When an empty response is ambiguous use a bounded unfiltered same-scope check before asserting absence.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-list.test.tsx` and `pnpm --filter @sentrybox/web test` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-filters.spec.ts`. Expect current IDs, counts and URL agree, hidden pages are traversable and changing order does not fetch the entire result.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B6 files and `Load bounded results and keep archives local to a generation`. Record the commit and evidence for independent review.

### Task B7 — Compact rows and quick look

**Files:** [B7 file map](#b7-compact-rows-and-quick-look).

**Interfaces:**
- Consumes: B6 Queue, B2 OperatorRow and `api.getIssueEvent(id, eventId, signal)`.
- Produces: `Activity({bins, from, to}: ActivityProps): ReactElement` and `QuickLook({api, row, dismiss}: PreviewProps): ReactElement`. `IssueRow` takes `issue: OperatorRow` and preserves a real scoped href.

- [ ] **Step 1: Write the failing test** — Use Playwright on the deterministic B6 seed. Run F01 at every listed width and reachable offset with both long names, F06, U01, U04, V01, V05 and V07. Record actual hit targets with elementFromPoint and real pointer centre clicks. Test Escape, late preview, touch, modified click, disabled and loading states.

```ts
test("fits the queue and keeps the selected row still", async ({page}) => {
  await openQueue(page,1280,800)
  const before = await measureQueue(page)
  expect(before.names).toHaveLength(13)
  expect(new Set(before.names).size).toBe(13)
  expect(before.firstY).toBeLessThanOrEqual(220)
  expect(before.complete).toBeGreaterThanOrEqual(8)
  await clickRowCheckboxCentre(page,0)
  expect((await measureQueue(page)).firstY).toBe(before.firstY)
  expect(new URL(page.url()).searchParams.get("project")).toBe("a")
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-rows.spec.ts`. Expect titles collide, navigation intercepts the pointer or the queue misses the height target.
- [ ] **Step 3: Implement** — Use a short heading with count, a compact search strip and a single table header whose selection controls reuse space. One real link per issue, separate checkbox, copy and preview controls, no inactive chevron. Show severity shape and text, deduplicated type and title, slug#ID, service or unknown, culprit, 24 bars with text range and count, matching count, precise matching time and keyboard UTC. Name the link in project#ID, service, title order. Show First seen for either first sort. Label group totals and chart exclusions accurately.
- [ ] **Step 4: Integrate** — Show New only for open generation one aged 0 to under 24 hours by server time, Regressed only for open higher generations with manual-reopen explanation, and the appropriate archived or lifecycle state. Add short deliberate hover, focus and explicit touch preview with exact release, environment, time, service and first application frame or missing state. No eager fetch per row, focus theft or layout shift. Cancel stale previews. Click and Enter still navigate in one step. Use compact phone cards and preserve semantic focus across transitions.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-rows.spec.ts` and `pnpm --filter @sentrybox/web test`. Expect 8/9 complete laptop rows, 7/8 with filters, one phone row with selection and filters, four at 761 × 800. All 13 names are unique, sort dates agree and the rail never steals a selection.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B7 files and `Show source, activity and status in compact accessible rows`. Record the commit and evidence for independent review.

### Task B8 — Refresh and return navigation

**Files:** [B8 file map](#b8-refresh-and-return-navigation).

**Interfaces:**
- Consumes: B6 Queue with its first-page revision and displayed bounds, B7 focused link, `App` history, B1 settings.
- Produces: `useQueueRefresh(api: OperatorApi, queue: Queue, paused: boolean, seconds: Refresh): RefreshState` yields `updates`, `stale` and `check(): Promise<void>`. `saveReturnPoint(value: ReturnPoint): void` and `readReturnPoint(): ReturnPoint | null` use validated history state.

- [ ] **Step 1: Write the failing test** — Use fake time for Off and every supported interval, background, offline, busy and resumed states. Simulate an arrival and expiry with unchanged total, late responses and identical data with a different cursor (BR3). Test U02, resize and modified keystrokes.

```ts
it("offers the changed rolling window without replacing the displayed one", async () => {
  const start = ui.displayedBounds()
  await ui.advance(30000)
  expect(ui.lastPoll().has("asOf")).toBe(false)
  expect(ui.displayedBounds()).toEqual(start)
  expect(ui.updatesAvailable()).toBe(true)
  expect(ui.maxConcurrentPolls()).toBe(1)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-list.test.tsx`. Expect no refresh signal or the list moves under the operator.
- [ ] **Step 3: Implement** — Default to 30 seconds. Pause on hidden, offline, edit, selection, confirmation and mutation. Resume with one eligible check. Poll one fresh first page at the same limit and sort without cursor or prior relative anchor. Keep custom endpoints and All semantics. Compare revision only. Signal Updates available, stale or offline with Retry. On explicit refresh clear selection, invalidate confirmations and reconcile loaded depth.
- [ ] **Step 4: Integrate** — Save the row ID, adjacent position, offset, loaded depth and asOf before pushing a detail. Rebuild up to that depth on Back or Issues. Restore focus to the row, nearest survivor or heading. Keep Forward on the last chosen occurrence. Add J/K, Enter, Space, /, Escape and ? with disable option, scope to relevant controls and preserve IME, editable and native shortcuts. No one-key writes.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-list.test.tsx` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-navigation.spec.ts`. Expect rows 7, 8, 9 and a page-three result restore without another search. No restored selections, overlapping polls or false alert from chart motion.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B8 files and `Signal queue changes and restore the investigation on return`. Record the commit and evidence for independent review.

### Task B9 — Selected occurrence and history

**Files:** [B9 file map](#b9-selected-occurrence-and-history).

**Interfaces:**
- Consumes: B2 operatorHistory, `api.getIssue`, `api.getIssueEvent`, B3 ownership and B8 ReturnPoint. `EventSummary.id` is an SDK ID. The corresponding `EventDetail` has `eventId` and a numeric `id`.
- Produces: `useOccurrence(api: OperatorApi, issue: IssueDetail, query: URLSearchParams, anchor: string | null): OccurrenceState` and `EventHistory({state, select, close}: HistoryProps): ReactElement`. `select(id: string, mode: "matching" | "all"): void` uses issue-scoped SDK IDs.

- [ ] **Step 1: Write the failing test** — Test U03 and V09 at 1, 31, 75 and 140, fresh links, two continuations, out-of-filter, expired, wrong owner, a missing group, back/forward and a response from the previous request arriving last (BR4).

```ts
it("keeps the last chosen evidence during a delayed switch", async () => {
  await ui.openFilteredIssue(41,"staging")
  expect(ui.selected()).toBe("fixture-41-1")
  expect(ui.counts()).toEqual([48,143])
  await ui.switchToAll("fixture-41-0")
  await ui.finishLateStagingRequest()
  expect(ui.outside()).toBe(true)
  expect(ui.payloadId()).toBe("fixture-41-0")
  expect(ui.downloadRow()).toBe(41000)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-detail.test.tsx`. Expect history walks from the first page or displays mismatched evidence.
- [ ] **Step 3: Implement** — Validate the group owner against the original scope before rendering evidence, then request the history with its exact slug. Use the filtered or deep-link anchor and the absolute asOf. Preserve both supported legacy paths. For navigation from a filtered list use its project scope, occurrence filters, asOf and matchingEventId. Never narrow write scope solely because the history request needs one owner. Show selected ID, occurrence time, service, environment, release and separate match and retained counts. Replace the current history entry on each change. Copy an exact private project/issue/event link without query text or local state.
- [ ] **Step 4: Integrate** — Render Newer, Older, First, Latest and History with one tab stop inside the open list, arrow navigation, Enter and Escape. Keep the active option in view across paging, resize and rotation. Offer explicit All, return to matches and expired-event recovery. Clear stale evidence while loading. When the detail and history disagree on group identity or retained counts, suspend actions and reread. Never pair a newer validator with a confirmation based on older group facts. Check projectId, issueId, eventId and row locator before promoting data or offering a single-event download. Keep whole-group export separate. No silent substitution. Preserve focus and a safe exit for missing groups.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-detail.test.tsx` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-history.spec.ts`. Expect a direct jump opens one bounded window, the correct event and matching downloads. Back and Forward retain the intended context.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B9 files and `Navigate directly to the chosen occurrence and preserve evidence identity`. Record the commit and evidence for independent review.

### Task B10 — Evidence and frame layout

**Files:** [B10 file map](#b10-evidence-and-frame-layout).

**Interfaces:**
- Consumes: B9 OccurrenceState, `NormalizedFrame`, `LogLocator` and the selected redacted `EventDetail`.
- Produces: `StackTrace({frames}: {frames: readonly NormalizedFrame[]}): ReactElement` and `MatchingLogs({locator}: {locator: LogLocator}): ReactElement` in their named components. `EventDetails` renders the selected evidence.

- [ ] **Step 1: Write the failing test** — Test V02, V03, V08 and U05 at the exact transition widths, two laptop sizes and phone. Use actual Tab presses starting at the focused issue heading after selection and on deep links. Test missing application frames, long Unicode, no timestamps, midnight, truncation and fallback logs.

```ts
test("exposes the stack even at occurrence 75", async ({page}) => {
  await openOccurrence(page,75,1280,800)
  const m = await measureEvidence(page)
  expect(m.firstApplicationY).toBeLessThanOrEqual(340)
  expect(m.completeFrames).toBeGreaterThanOrEqual(2)
  expect(m.nextSectionVisible).toBe(true)
  expect(m.selectedVisible).toBe(true)
  expect(await tabsFromHeadingToEvidence(page)).toBeLessThanOrEqual(6)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-evidence.spec.ts`. Expect the active occurrence is separated from its frames or history consumes the Tab sequence.
- [ ] **Step 3: Implement** — Use a compact back link and header with full message, status, actions and one strip of totals and dates. Deduplicate identical messages only. Add a visible keyboard jump to the stack early in DOM order and move focus to the actual evidence on activation. Keep history closed after a choice and reveal selection plus stack. Preserve order within application and library groups. Reflow below 240 px available path width, keep file and line together, expose libraries and only supplied context.
- [ ] **Step 4: Integrate** — Place matching logs adjacent to the stack. Show confidence, query, UTC interval, fallback explanation, copy result and an explicit destination. No background search. Include breadcrumbs with seconds, date changes, unknown and exact UTC, tags, contexts, extras, truncated state and normalized JSON on demand. Keep group delivery separate with a visible failure state. Update packaged smoke assertions to the new accessible names while retaining evidence checks.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-evidence.spec.ts` and `pnpm --filter @sentrybox/web test`. Expect first application frame by y=340 on laptops and y=700 on 390 × 844. Every keyboard path meets the six-Tab limit, with no unsolicited log traffic.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B10 files and `Place readable stack evidence beside the selected event`. Record the commit and evidence for independent review.

### Task B11 — Guarded issue actions

**Files:** [B11 file map](#b11-guarded-issue-actions).

**Interfaces:**
- Consumes: A2 If-Match, B3 canAct, B6 queue, B9 HistoryPage validator, `runIssueBatch`, `BatchGate.acquire()` and `invalidate()`.
- Produces: `IssueMutation = "resolve" | "reopen" | "delete"`. Require `mutateIssue(action: IssueMutation, id: number, validator: string): Promise<IssueMutationResult>`. Extend `BatchTarget` with `projectSlug: string` and `validator: string` and `IssueMutationResult` with `"stale"`. Retain skipped and not-submitted batch outcomes.

- [ ] **Step 1: Write the failing test** — Test F04, F05, U03 and V10. Mix statuses, Shift ranges and duplicate IDs, then abort scope while three are pending. Test typed 404 and 412, invalid 200, redirected 204, lost response, failed reconciliation, stale catalogue and valid reopen (BR5).

```ts
it("preserves one guarded attempt per target", async () => {
  const mutateIssue = vi.fn().mockResolvedValue("stale")
  const out = await runIssueBatch({mutateIssue},"delete",[target,target],() => true)
  expect(mutateIssue).toHaveBeenCalledTimes(1)
  expect(mutateIssue).toHaveBeenCalledWith("delete",target.id,target.validator)
  expect(out.map(x => x.result)).toEqual(["stale"])
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/batch-issues.test.ts`. Expect the batch drops the condition or a detail button bypasses the common path.
- [ ] **Step 3: Implement** — Route all list, single and detail lifecycle actions through one guarded operation. Enforce fresh owner, settled query and validator at confirmation. Freeze explicit deduplicated targets, show eligible and skipped counts, select displayed or shift range only, preserve append, clear on scope, applied query, sort, refresh or navigation. Explain whole-group effect including unmatched events for both single and batch actions. Name checkboxes by stable issue ID and title. Mark the master checkbox mixed when appropriate. Keep pending delivery consequences clear even if exact counts are unavailable. Put Reopen in More. Isolate permanent Delete with project, group and event impact and pending delivery consequences. Focus Cancel, restore trigger after dismissal and close menus cleanly.
- [ ] **Step 4: Integrate** — Synchronously acquire the app gate, handle double-click and key repeat, keep three in flight at most, stop new dispatch on invalidation and drain. Use If-Match in the client and fixture. Require the exact 200 ID and resolved or unresolved status with valid shape, or non-redirected 204 for deletion. Never replay, drop a condition or infer failure from network loss. Report each outcome. Refresh the loaded extent and facets once after each settled batch. Keep explicitly rejected visible rows selected. Unselect stale or uncertain targets and require a successful reread and deliberate reselection. Distinguish missing from confirmed deletion. Invalidate older Load more responses and restore focus to the first visible failure or a persistent heading. Reread the validator before another action. Preserve feedback on refresh failure. Clear removed detail, local marker and stale modal state. Test 143-event reopened, resolved seven-event and final-group deletes including Back.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/batch-issues.test.ts` and `pnpm --filter @sentrybox/web test` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/refined-actions.spec.ts e2e/fixture-flow.spec.ts`. Expect one announcement per gesture, at most three writes per tab, no stale mutation, no blank page and no leaked selection.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B11 files and `Apply conditional writes and reconciliation to every issue action`. Record the commit and evidence for independent review.

### Task B12 — Delivery retry confirmation

**Files:** [B12 file map](#b12-delivery-retry-confirmation).

**Interfaces:**
- Consumes: `api.getIssue`, `WebhookDelivery`, `WebhookRedrive`, B3 canAct and B11 app gate. Preserve the existing server retry route.
- Produces: `RetryDeliveryDialog({issue, delivery, confirm, cancel}: RetryProps): ReactElement`. Keep `retryDelivery(id: number): Promise<WebhookRedrive>` with validated 202 and original outbox ID.

- [ ] **Step 1: Write the failing test** — With a fake receiver test dead-letter 77, pending, suppressed, changed retry history, Cancel, cross-project change, double activation, 202, 404, 409 and lost reply. Verify the re-read and separate deliberate action.

```ts
it("does not replay an uncertain retry", async () => {
  await ui.confirmDeliveryRetry(77)
  await ui.loseRetryReplyAndReconcile()
  expect(api.retryDelivery).toHaveBeenCalledTimes(1)
  expect(api.retryDelivery).toHaveBeenCalledWith(77)
  expect(ui.claimsDelivered()).toBe(false)
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-detail.test.tsx`. Expect the current flow submits without a fresh, scoped confirmation.
- [ ] **Step 3: Implement** — Reread ownership, original dead-letter eligibility and absence of pending retry before confirmation and validate again before dispatch. Cancel on any changed context, entry or retry history. Name project, issue, delivery and external effect. Focus Cancel. Lock a single request to the original outbox ID with no issue validator.
- [ ] **Step 4: Integrate** — Validate a matching 202 as queued only. Reconcile 404, 409, malformed and uncertain responses by reading the owning issue. Never auto-replay. Keep the dispatcher, content and destinations unchanged. Recheck the read-only wrapper covers every mutation.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm exec vitest run --config vitest.workspace.ts --project @sentrybox/web apps/web/src/routes/issue-detail.test.tsx` and `pnpm --filter @sentrybox/web typecheck && pnpm --filter @sentrybox/web test && pnpm --filter @sentrybox/web e2e`. Expect one deliberate queue operation, no external traffic in tests and all console regressions green.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the B12 files and `Confirm and reconcile eligible delivery retries`. Record the commit and evidence for independent review.
