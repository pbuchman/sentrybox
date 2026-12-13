# SentryBox Refined Preview and Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the integrated change on a separate Home Dev preview, show its value in English and verify the protected release end to end.

**Architecture:** Use an independently reviewed, operator-run preview with a disposable SQLite database and private access. Keep the shared release on the existing successful main push and approved image path.

**Tech Stack:** Linux amd64, existing Dockerfile, isolated Compose and Caddy, Node.js test runner, Chromium, Google Chrome, Markdown and GitHub Actions.

**Spec:** [Approved design](../specs/2026-12-13-sentrybox-refined-design.md) · [Interface](../specs/2026-12-13-sentrybox-refined/interface.md) · [Data contract](../specs/2026-12-13-sentrybox-refined/data.md) · [Acceptance](../specs/2026-12-13-sentrybox-refined/acceptance.md) · [Delivery](../specs/2026-12-13-sentrybox-refined/delivery.md) · [Execution order](2026-12-13-sentrybox-refined.md)

## Global Constraints

- Use the approved design at `249b66a317e4a09c33955ed5768b8107c72537ff` and the [shared constraints](2026-12-13-sentrybox-refined.md#shared-constraints). Dot coordinates assignments. Use executing-plans within each assigned thread. No undeclared nested workers.
- Node.js 22.23.2 and pnpm 10.29.3 for development. Keep the pinned shipping runtime separate. Synthetic data only for writes and evidence.
- Never deploy a branch image to the shared target. No public preview, production rollout, live data copy, real delivery, persistent control change or expanded permissions.
- Read the current Home Dev secrets policy before configuration, credentials or deployment. Use only separately authorized infrastructure. Do not weaken existing guards or change recorded migrations.
- Do not publish private evidence, local records, credentials, operational endpoints or screenshots of incidents. The README uses real product pixels from synthetic data only.
- Follow the [delivery sequence](../specs/2026-12-13-sentrybox-refined/delivery.md#sequence-and-reset-rules) and require the complete [acceptance matrix](../specs/2026-12-13-sentrybox-refined/acceptance.md). An unverified gate stays blocked.

## Review Focus

- **CR1** A correct tag with substituted bytes or a stale review cannot start a preview.
- **CR2** A lost start response, occupied port or partial cleanup cannot replace another run or damage shared storage.
- **CR3** A committed write can outlive a disconnected browser. A reread and restart must show one effect.
- **CR4** A beautiful capture with a different service or event from the written walkthrough fails documentation review.
- **CR5** A second schedule wake or changed PR base cannot duplicate a release or inherit stale approval.

---

## Preview record and ordering

C1 and C2 are code tasks for Astra Persistent. Rehearse them first against a disposable local runtime in a separate unprivileged environment. Never run candidate-supplied scripts with host privileges. **Stop before C3 for Gates 1 and 2.** C3 is a documentation task after correction and retest. The operational gates below are instructions for Dot and independent reviewers. Use the existing approval and release pipeline. Require explicit access to the isolated runtime before use.

- Use a private, per-run record outside the checkout. `PREVIEW_RECORD` points to its protected file. `expected` comes from the independently recorded review and approved builder output. `manifest` describes the transferred candidate. Compare repository, run ID, approved commit, tree, launcher and image archive SHA-256, Linux amd64 image ID, revision label and passing scan, packaging and smoke results. Recompute file checksums and inspect the actual loaded image. Never trust a checksum supplied solely by the received bundle.
- Record distinct ports, private origin, approved runtime identity, synthetic project configuration, ownership labels and resource names. Pass protected file references for disposable credentials. Never include a secret in the record, Git, process arguments or evidence. `PreviewState` reports run ID, commit, imageId, owned resources, verified routes and readiness. Expose status without credentials. A local rehearsal uses an explicitly separate record and cannot satisfy the Home Dev gate.
- Use `SeedPlan` with clock, variant, synthetic projects, webhookEvents and other grouped facts. `ExpectedFacts` binds these to observed server-assigned IDs through known ingested event IDs. Use `queue`, `filtered`, `history`, `large` and `exceptions` as the variants. The fixture's visible #41 is stable. A new SQLite store may assign another number. Compare event membership in addition to the count.
- Test helpers such as `recordingRuntime` and `openFixtureProject` live in the indicated test files. The first records start, inspect and cleanup effects. The second uses the fixture app on port 4174 with a fresh browser context. Never construct an acceptance target from a free-form URL.

## File map

Paths are relative to the repository root. The test files belong to the same task as the production files. Respect the shared-file order in the execution index.

### C1 Isolated preview lifecycle

- Create `deploy/preview/compose.yaml`, `deploy/preview/Caddyfile`, `deploy/preview/preview.mjs`, `docs/examples/intexuraos-home-dev/runbooks/refined-preview.md`.
- Test `test/container/refined-preview.test.mjs`.

### C2 Packaged persistence and recovery

- Create `scripts/acceptance/refined-preview-seed.mjs`.
- Test `scripts/acceptance/refined-preview-seed.test.mjs`, `apps/web/e2e/refined-preview.integration.mjs`.

### C3 English product walkthrough

- Create `docs/images/sentrybox-mark.svg`, `docs/images/fixture-dark.png`, `docs/images/fixture-mobile.png`.
- Modify `README.md`, `docs/images/fixture-issues.png`, `docs/images/fixture-occurrence.png`, `docs/README.md`, `docs/specification.md`, `docs/reference/sentry-compatibility.md`, `docs/examples/intexuraos-home-dev/runbooks/refined-preview.md`.
- Test `apps/web/e2e/fixture-flow.spec.ts`, `scripts/docs/verify-documentation.test.mjs`.

## Work packages

### Task C1 — Isolated preview lifecycle

**Files:** [C1 file map](#c1-isolated-preview-lifecycle).

**Interfaces:**
- Consumes: The unchanged [Dockerfile](../../../Dockerfile), [starter topology](../../../deploy/standalone/compose.yaml), [private TLS routes](../../../deploy/standalone/Caddyfile) and a trusted review record. Use separate resources for the preview.
- Produces: `validatePreview(manifest, expected): void` and `runPreview(command, record, runtime): Promise<PreviewState>` in `preview.mjs`. Export without executing on import. CLI `node deploy/preview/preview.mjs <verify|start|status|stop> --record "$PREVIEW_RECORD"` on the approved isolated target.

- [ ] **Step 1: Write the failing test** — Use node:test with an injected runtime spy. Test a valid manifest, unreviewed SHA, failed scan, image or byte mismatch, port or volume collision, unavailable isolation, failed readiness, repeated requests, restart, stale owner and cleanup after partial failure (CR1 and CR2). Inspect the effective Compose specification too.

```js
test("rejects changed bytes before starting any service", async () => {
  const record = validSyntheticRecord()
  const runtime = recordingRuntime({receivedChecksum: differentChecksum})
  await assert.rejects(runPreview("start",record,runtime), /checksum/i)
  assert.equal(runtime.starts.length,0)
})
test("reconciles an acknowledged but disconnected launch", async () => {
  await runPreview("start",record,runtime)
  const again = await runPreview("start",record,runtime)
  assert.equal(runtime.starts.length,1)
  assert.equal(again.imageId,record.expected.imageId)
})
```

- [ ] **Step 2: Confirm RED** — run `node --test test/container/refined-preview.test.mjs`. Expect no isolated launcher or ownership check exists.
- [ ] **Step 3: Implement** — Implement the manifest contract above. Verify approved source, bundle, scan, transfer, unique run-owned names and free ports before any launch. Use a private, unprivileged runtime, new synthetic store, read-only config, restricted temporary files, isolated network and no external delivery. Bind only loopback TLS endpoints reachable through the approved private access path. Keep ingest and private hosts distinct. Prove the public side cannot serve /api/operator. No host control socket in containers, shared paths, ambient live configuration or implicit image pull.
- [ ] **Step 4: Integrate** — Write the English runbook alongside the launcher. Inspect a recorded instance before retrying. Reuse an identical healthy run, reject a mismatch, and on failure clean up only verified run-owned resources. Verify shared health and identity are unchanged. Rehearse locally inside authorized isolation. Independent review precedes any Home Dev preview.
- [ ] **Step 5: Verify GREEN** — rerun `node --test test/container/refined-preview.test.mjs` and `pnpm test:ops && pnpm test:docs`. Expect invalid or conflicting inputs start nothing, repeated start is safe, and cleanup never touches an unrelated object.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the C1 files and `Add an isolated reviewed preview path for synthetic Home Dev checks`. Record the commit and evidence for independent review.

### Task C2 — Packaged persistence and recovery

**Files:** [C2 file map](#c2-packaged-persistence-and-recovery).

**Interfaces:**
- Consumes: C1 verified PreviewState, A3 expected facts, A6 endpoints, B2–B12 UI and the patterns in `apps/web/e2e/standalone.integration.mjs`. Use the real packaged listener and a dedicated synthetic receiver in isolation.
- Produces: `buildSeed(now, variant): SeedPlan` and `seedPreview(record, plan): Promise<ExpectedFacts>` in the seed module. The separate Node integration test consumes `PREVIEW_RECORD` and emits sanitized per-case results with the revision. The normal acceptance glob runs only synthetic unit tests.

- [ ] **Step 1: Write the failing test** — Check fixture determinism, disjoint IDs, no seed on the shared origin, and the five datasets. Include a second session, restart and a synthetic failure path where a lost acknowledgment still committed (CR3). Use the generated expected IDs in evidence comparisons.

```js
test("preserves the intended filtered split", () => {
  const plan = buildSeed(fixedNow,"queue")
  const group = plan.webhookEvents
  assert.equal(group.length,143)
  assert.equal(group.filter(e => e.environment === "staging").length,48)
  assert.equal(new Set(group.map(e => e.service)).size,1)
})
test("rejects a target without verified preview ownership", async () => {
  await assert.rejects(seedPreview(foreign,plan), /ownership/i)
  assert.equal(sentRequests.length,0)
})
```

- [ ] **Step 2: Confirm RED** — run `node --test scripts/acceptance/refined-preview-seed.test.mjs`. Expect the isolated seed and target check are missing.
- [ ] **Step 3: Implement** — Derive inputs from the acceptance table, anchor real timestamps to the recorded run clock inside retention and use fixed time for local deterministic tests. Ingest synthetic envelopes through the packaged paths. Map server-assigned IDs to seeded SDK IDs. Calculate expected counts, neighbours and export membership independently. Share no credentials, personal data or executable browser sessions. Isolate QA and UX stores by reset or distinct runs.
- [ ] **Step 4: Integrate** — Drive actual Chromium interactions, typed and pasted filters, scope exit, a new event during confirmation, receipt conflicts, stale writes, cancellation, lost replies, deletion of the last issue and dead-letter redrive. Compare downloaded event JSON and decoded group gzip with expected redacted IDs. Repeat reads after fresh browser and process restart. Use a fake internal receiver only in its dedicated test profile. Check ordinary preview delivery stays off. Keep credential steps out of traces, video, screenshots, logs and errors.
- [ ] **Step 5: Verify GREEN** — rerun `node --test scripts/acceptance/refined-preview-seed.test.mjs` and `pnpm test:acceptance` and, on the verified local disposable C1 instance, `PREVIEW_RECORD="$PREVIEW_RECORD" node --test apps/web/e2e/refined-preview.integration.mjs`. Expect all cases pass with the expected event set across restart. Missing or foreign target fails closed. Exercise the same harness on the reviewed preview in Gate 2.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the C2 files and `Rehearse the operator workflow against a disposable packaged database`. Record the commit and evidence for independent review.

### Task C3 — English product walkthrough

**Files:** [C3 file map](#c3-english-product-walkthrough).

**Interfaces:**
- Consumes: A corrected build that passed independent QA and UX at Gate 2, the B1 cube, the B2 public demo and B10 frame order. Capture only the rendered synthetic demo.
- Produces: A reproducible English README investigation, actual Light, Dark and phone captures, accessible alt text, linked setup and accurate product and operations documentation. `apps/web/e2e/fixture-flow.spec.ts` proves the visible demo story.

- [ ] **Step 1: Write the failing test** — Add a demo walkthrough that distinguishes two same-title issues by service and ID, reaches both application frames, filters 48 of 143 and verifies the visible selected identity. Verify the four local PNGs and mark are referenced, nonempty and have meaningful alt text (CR4). Check current screenshots manually for mismatches.

```ts
test("repeats the README investigation", async ({page}) => {
  await openFixtureProject(page,"intexuraos")
  const link = page.getByRole("link",{name:/intexuraos#41.*whatsapp-service/i})
  await expect(link).toHaveCount(1)
  await expect(page.getByRole("link",{name:/intexuraos#45.*checkout-worker/i})).toHaveCount(1)
  await link.click()
  await expect(page.getByText("handleWebhook",{exact:true})).toBeVisible()
  await expect(page.getByText(/webhook\.ts:119:9/)).toBeVisible()
  await expect(page.getByText("Matching logs",{exact:true})).toBeVisible()
})
```

- [ ] **Step 2: Confirm RED** — run `pnpm test:docs`. Expect the new capture set or walkthrough references are absent.
- [ ] **Step 3: Implement** — Start with the problem of two identical TypeErrors across services. In the fixed-clock fixture distinguish #41 from #45, verify #41 opens production `2026.07.30-a`, then filter to staging `2026.07.29-b` and verify `fixture-41-1` with 48 of 143 matches. Explain the synthetic service variation and preserve the real grouping rules. Verify `processRequest` at `src/workflows/process-request.ts:42:17` and `handleWebhook` at `src/routes/webhook.ts:119:9` before naming them. Show why private grouping and redacted evidence help, then point to the exact project, issue, release, environment and first relevant frames. Identify the selected event and explain the role of the LogQL query without implying logs were read. Include the local fixture command and a distinct first real install path. Verify all numbers and labels against current rendered data.
- [ ] **Step 4: Integrate** — Replace both obsolete captures. Include a legible 1440 × 900 queue and detail, a distinct Dark example and 390 × 844 phone view, with declared dimensions and short captions. Use the actual mark and UI. No overlays, external domains or private data. Check repository rendering at desktop and mobile width. Explain supported SDKs and limits, retention, private access, cost of operating storage, validation, local preferences, downloads and preview cleanup. Keep the approved packet intact and update its index status.
- [ ] **Step 5: Verify GREEN** — rerun `pnpm test:docs` and `pnpm --filter @sentrybox/web exec playwright test --project=chromium e2e/fixture-flow.spec.ts` and an independent `pnpm dev:web:fixtures` walkthrough from a clean checkout. Expect a fresh reader can reproduce the screenshots, match both services, identify the frame and distinguish local demo from real installation.
- [ ] **Step 6: Commit** — use the [path-only procedure](2026-12-13-sentrybox-refined.md#committing-one-task) with the C3 files and `Demonstrate the finished investigation in the English README`. Record the commit and evidence for independent review.

## Gate 1 — Review and establish the preview

- [ ] **Lead** — finish A, B, C1 and C2 on the integration branch. Run the [candidate checks](2026-12-13-sentrybox-refined.md#candidate-checks). Record the clean source commit and tree, failing baseline cases, fixes and test output.
- [ ] **Code reviewer** — inspect the complete change from the verified base, including packaging, launch code, synthetic test paths and infrastructure boundaries. Reproduce critical failures independently. Record specific defects or approval of this exact revision. Return changes to the author and verify the corrected diff. No unreviewed deployment code runs on Home Dev.
- [ ] **Release engineer** — record baseline shared service identity, readiness, routes, storage and delivery health. Confirm a separate authorized target exists, that the actual app can reach it privately in Chrome, and that network and resource isolation are effective. If unavailable, block this gate. No fallback to shared data.
- [ ] **Release engineer** — in an isolated builder use `git archive --format=tar "$REVIEWED_SHA"` from the verified repository, extract to a fresh directory, and build there with `docker buildx build --platform linux/amd64 --pull --load --label "org.opencontainers.image.revision=$REVIEWED_SHA" --tag "$PREVIEW_IMAGE" .`. Use a unique local tag for transport only. Resolve its image ID and compare before and after each check. Do not publish it.
- [ ] **Release engineer** — on the isolated Linux builder use the same frozen dependencies and Chromium as CI. Run `SENTRYBOX_IMAGE="$PREVIEW_IMAGE" pnpm test:starter`, `trivy image --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 "$PREVIEW_IMAGE"` with the CI-pinned scanner and `SENTRYBOX_BROWSER_SMOKE=1 deploy/home-dev/verify-container.sh "$PREVIEW_IMAGE"`. Require successful exits and the actual scanner report. Record the archive SHA-256, launcher checksum and image identity before authorized private transfer. Recheck received bytes and source identity.
- [ ] **Release engineer** — run C1 verify, start and status in order on that target. Require exact identity, readiness, loopback-only browser reachability through approved routing, independent volume and no outbound delivery. Rehearse wrong SHA, failed scan, checksum mismatch, occupied port, restart, duplicate launch, partial cleanup and failed readiness with controlled disposable inputs. Record unchanged shared identity. Leave the verified candidate available for Gate 2.

## Gate 2 — Independent product acceptance

- [ ] **QA** — rerun the C2 integration command only against a fresh, verified synthetic instance. Test all rows of the [regression register and additional checks](../specs/2026-12-13-sentrybox-refined/acceptance.md#regression-register), including three-page ordering, all polling states, validators, eligibility, redrive, exports, persistence, fresh profile, restart, fake receiver and workload. Confirm no shared effects. Use a separate verification dataset for UX.
- [ ] **UX** — use Google Chrome through Computer Use on the actual reviewed preview. Log start/stop intervals for at least 30 active minutes on the combined candidate, excluding waits, references, setup and reporting. Measure all specified viewports, transition widths, 100/150/200% zoom, rotation, touch emulation, real keyboard travel, contrast and reduced motion. Show reproducible before/after evidence without real incident data. Inspect the dated official list and issue references from the [design](../specs/2026-12-13-sentrybox-refined-design.md#reference-views). Attribute reference images and distinguish missing comparisons.
- [ ] **UX** — record separate Light and Dark scores for Sentry similarity, aesthetics, consistency, density, intuitiveness, responsiveness, accessibility and efficiency. Require **16 individual scores of at least 9/10**, with task evidence. Never average away a failed case. Record at least 3:1 focus contrast and 4.5:1 normal text contrast. Keep actual device observations distinct from emulation.
- [ ] **Dot** — reconcile one row per case with ID, reviewer, revision, environment, seed, expected versus actual result, evidence, status, finding, fix and retest. Return each defect to the author. Repeat Gate 1 for changed code and the affected Gate 2 checks. Restart the full walkthrough if the candidate changed materially. Require all mandatory evidence on the final candidate. Only then proceed to C3.
- [ ] **Coordinator recovery drill** — use a private rehearsal record and simulated effects. Test two wakes on the same stage, a stopped worker and an absent acknowledgment after launch, PR creation or merge (CR5). Assert one owner, one side effect and one owner-accessible link per actual new chat. A missing record or ambiguous effect suspends the dependent action. Do not perform a real duplicate operation as a test.

## Gate 3 — Final revision and one PR

- [ ] **After C3** — rerun the candidate checks, then repeat the clean README walkthrough and documentation tests. Code reviewer inspects the final diff. QA, UX and release each record conclusions for the final candidate. To carry over evidence after a documentation-only change, prove unchanged build inputs and runtime content, including the launcher and harness. Check the actual Dockerfile, .dockerignore and content hashes. Otherwise repeat preview and affected checks. Record any equivalence explicitly.
- [ ] **Release engineer** — verify head and base, then open or update exactly one draft implementation PR to main under the owner launch mandate. Include behaviour, tests, migration impact, safe screenshots, acceptance summary and rollback notes in English. Exclude private evidence, chat links and local paths. Inspect the real PR head, proposed merge tree, required checks, independent findings and repository approval rules.
- [ ] **Dot** — if the base advances, compare again, integrate the new base and retest every changed input. Prove a stale green run cannot pass by substituting a different base in the private rehearsal (CR5). Before merge simulate release failure in isolation and record recovery with the previous compatible image and all subsequent test writes preserved. Obtain explicit final reviewer decisions. Mark ready only after pre-merge evidence and applicable checks pass. Respect any further ready-state protections and approvals. Never override a failing or missing check.

## Gate 4 — Verified merge and Home Dev release

- [ ] **Release engineer** — under the launch mandate merge through repository controls pinned to the approved head and verified base. If the result is uncertain, inspect the existing PR and actual main before further action. Record merge commit, tree and successful main push run for that revision.
- [ ] **Release engineer** — verify [release-image.yml](../../../.github/workflows/release-image.yml), the approved OCI index digest, the scanned linux/amd64 manifest, provenance, source revision and actual runtime identity. Inspect deployment through the [existing protected path](../specs/2026-12-13-sentrybox-refined/delivery.md#pre-merge-deployment-and-rollback). The preview digest cannot stand in for the released index. If a later revision supersedes it, verify ancestry, included changes and the actual deployed release. Never force a stale release.
- [ ] **Release engineer** — compare readiness, private and public routing, deployed assets, storage and delivery health with baseline. On shared Home Dev restrict manual checks to read-only Issues and a safe detail. No case mutations, provisioning, exports or delivery tests. Record safe evidence privately.
- [ ] **Failure handling** — refer to the failure rehearsal from Gate 3. Preserve automatic recovery. For a real failure follow [backup and recovery](../../examples/intexuraos-home-dev/runbooks/backup-and-recovery.md) only within existing authority and with compatible live storage. Require intervention on incompatible state or possible data loss. No snapshot rewind. Report a rollback as failed delivery.
- [ ] **Dot** — verify cleanup of only the preview resources owned by this run and unchanged unrelated resources. Reconcile all worker states. Disable the saved check on completion or cancellation and verify inactivity. Report PR, exact head, merge, CI, release, index and running image, independent reports, documentation, residual issues and cleanup. Keep the final proof private.
