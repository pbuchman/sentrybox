# Batch Issue Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve or delete a deliberate multi-selection on the operator issue list without losing scope, accessibility or trustworthy outcome reporting.

**Architecture:** Local list selection and immutable action snapshots feed a bounded per-ID runner. The existing private API remains the only write boundary. An independent UX reviewer exercises the rendered, synthetic candidate in Chromium.

**Tech stack:** React 19, TypeScript, Vite, Vitest/Testing Library, Playwright Chromium, pnpm 10.29.3, Node 22.23.2.

**Spec:** [Batch actions for operator issues](../specs/2026-12-10-batch-issue-actions.md).

## Global constraints

Only the active project's rendered issue IDs are selectable. Never transfer selected IDs across search, projects or routes. Never load unseen IDs for selection. Maximum three concurrent writes across navigation scopes within a tab; zero automatic mutation retries. Never delete or resolve real records to test this work. No unrelated integration or operator configuration edits.

## Review focus

- Appending results between selecting and clicking must not silently select additional records.
- A lost delete response is not a failed deletion or confirmed success. A 404 is not a confirmed deletion.
- Mixed-status selection and filtered evidence must clearly communicate actual scope.
- Leaving a route mid-batch must not initiate further queued writes in that abandoned context or update the new context.
- Focus and the result summary survive removing the last row, partial failures and refresh failure on narrow screens.

## 1. Pin the mutation boundary and bounded runner

- [ ] In new `apps/web/src/batch-issues.test.ts`, exercise manually released promises: frozen unique IDs in selection order, max three concurrent writes, all promises settled, empty input, 204/typed 404/proxy 404/500/transport exception and stopping queued work as not submitted after scope exit. Pin a shared submission gate so navigation cannot cause the next batch to exceed the tab-wide cap. Demonstrate RED via `pnpm --filter @sentrybox/web test -- batch-issues` or targeted root Vitest project invocation.
- [ ] Add `apps/web/src/batch-issues.ts` with typed snapshot entries (ID/title/status), action, per-ID discriminated outcome, cancellation guard for undispatched work and progress callback. Dispatch via the injected OperatorApi. Add narrow batch-aware private operator methods in `apps/web/src/api/client.ts` without changing the existing single-operation behavior. Use redirect error mode; return only non-redirected exact 204 (delete) or runtime-validated 200 with matching numeric ID and resolved status (resolve). Require typed 404 error code and issue-specific contract to mark missing; proxy 404, malformed JSON, redirect and unexpected success are unknown. Cover with real Response objects in client.test.ts; server error text must not enter the UI.
- [ ] Verify green unit cases and inspect the server contract against `apps/server/src/api/issues.ts` and `apps/server/src/storage/issue-repository.ts`. Override the new mutation method in createReadOnlyApi and test that the underlying fetch is never called. Implement the fixture adapter against in-memory records only. Preserve all single-record tests.

## 2. Integrate deliberate selection in the issue list

- [ ] Extend `apps/web/src/routes/issue-list.test.tsx` before implementation. Cover mobile and desktop, explicit and mixed selection, selection of displayed rows only, duplicate titles, new rows on Load more, non-default sorting, clearing filters/project, switching routes, repeated project query parameters, foreign mocked row outside the active project (no checkbox or write), read-only gating, resolvable count and empty selection. Confirm failing cases.
- [ ] Pass readOnly from `apps/web/src/app.tsx` to IssueList; keep shared busy state/token above the keyed route. Its synchronous gate must stop launch across filter, navigate, popstate and unmount, also guarding same-tick double click. Update `components/issue-row.tsx` with independent selection props and a native checkbox outside the details link. In `routes/issue-list.tsx`, canonicalize project query parameters and use a Set of IDs limited to the active scope, checking project slug on each row at selection and again when freezing the submission; ref guards and scope tokens prevent double submission or stale completion. Add focused `components/issue-selection-toolbar.tsx` if it reduces route complexity. Style narrow-width interactions in `styles/app.css`; no dependency changes.
- [ ] Re-run tests for detail links, query preservation, Load more, sorting and responsive layout, in addition to the new selection tests.

## 3. Confirm deletion and reconcile progress/outcomes

- [ ] Write RED tests for Cancel/Escape/focus return, exact issue count despite filters, disabling duplicate submission, mixed resolved/unresolved, all-success/empty view, partial success/missing/unknown, refresh failure, delayed completions after filter switches or unmount, delayed same-scope Load more completing after a successful delete and refresh, A → B submission lock until outstanding writes settle, last rendered page failures, explicit subsequent action, unknown IDs unselected/ineligible until successful reread including a newer generation, and safe refresh with no additional writes.
- [ ] Reuse `components/confirm-delete-dialog.tsx` via a backward-compatible single/batch presentation, or share its modal primitive. Keep the single issue detail dialog's existing copy/tests intact. Render progress/status and error counts outside transient toolbar and empty/non-empty branches. Expose detail for unsuccessful outcomes by ID/title. Disable conflicting in-scope submissions. Stale dialog callbacks never widen the target snapshot.
- [ ] Apply confirmed local effects; then one scoped read refresh of rows/facets preserving prior visible extent or conservatively maintaining visible rows until refresh succeeds. Separate mutation scope from read generation; invalidate read/list + pagination generations at mutation start and reconciliation even when filters do not change. Delayed responses cannot resurrect IDs, replace fresh cursors or change loading status. Acknowledge server-side changes independently of whether rereading data succeeded.
- [ ] Run web Vitest, typecheck, lint and build. Validate no public/private API or authentication changes.

## 4. Browser verification and independent review

- [ ] Extend `apps/web/e2e/fixture-flow.spec.ts` for fixture-only multi-select, mixed status, Cancel then Delete, desktop keyboard and mobile (e.g. 390x844) with no horizontal scrolling, dialogs/focus and status changes. In `apps/web/e2e/operator-flow.spec.ts` or dedicated sibling, use loopback intercepted synthetic routes for a deterministic 204 + 404 + lost-response batch, explicit refresh/retry, exact submitted IDs and request counts. Model persisted effects before abort to distinguish lost acknowledgement. Tests must fail against the original UI and pass after implementation.
- [ ] Run root `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm --filter @sentrybox/web test`, `pnpm test:docs`, and `pnpm --filter @sentrybox/web e2e` with Chromium installed. Record actual checks and failures, not just commands. Preserve existing suite coverage.
- [ ] Open a dedicated PR, provide exact head SHA and reproduction instructions. A different code reviewer inspects the actual diff; address findings and recheck the final SHA. Separately, a UX reviewer who did not implement the change uses `pnpm dev:web:fixtures` on loopback, opens `/?project=intexuraos&status=all`, selects two rows, cancels and then confirms, and repeats using only keyboard and a phone viewport. Use intercepted E2E mode for the partial-failure scenario. Record findings by severity, correct actionable problems, have reviewer recheck fixes. GitHub Actions green before merge.

## 5. Release and deployment

- [ ] Follow the repository's existing release policy and published image workflow; never invent provenance, bypass checks or deploy from a dirty working tree. Verify the reviewed merge SHA, successful packaging workflow, exact revision and Linux amd64 published digest. Record previous deployed digest for rollback.
- [ ] Use the approved private deployment procedure and pinned digest; no config/secrets changes or data reset. Smoke-check actual deployed revision/image, private UI, health/readiness and that its assets match the reviewed candidate. Inspect public ingress only as required by normal non-mutating checks. Verify button presence read-only; do not approve a dialog or mutate any real record.
- [ ] Report PR/release, checks, independent code and UX findings/fixes, deployed digest and read-only verification (distinguish synthetic destructive coverage from live read-only smoke). On a failed smoke use the existing rollback path and verify prior operation. Archive workspace only after integration and clean status.
