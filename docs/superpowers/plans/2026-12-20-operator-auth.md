# Private operator authentication Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Protect the private console and API with Workspace login while preserving scoped automation on both hosts and public SDK intake.

**Architecture:** One Fastify boundary distinguishes Google sessions from installation and service credentials. Local SQLite holds sessions separately from events. One responsive login page serves desktop and mobile browsers.

**Tech Stack:** Node >=22.22.2 <23, pnpm 10.29.3, Fastify 5, better-sqlite3, openid-client 6, React, Vite, Vitest, Playwright, Python 3.9+, curl, Docker Compose.

**Spec:** [Approved operator design](../specs/2026-12-20-operator-auth-design.md) plus Gemini UX review requested for mobile and desktop.

## Global Constraints

- Tailscale HTTPS only for Home Dev operators. Public DSN intake unchanged. No anonymous fallback.
- One configured Workspace domain, all members have full operator access. No user database, roles, history feature, admin UI or native client in this release.
- One GCP project and one Web client now. Future native clients use separate audiences and system browser PKCE under that project.
- Never put deployment values, secrets or production captures in Git, prompts, screenshots, logs or command arguments. Use fictional fixtures. Follow the verified Home Dev policy.
- Work from a reconciled branch containing the approved spec and latest upstream changes including migration 011. Preserve unrelated edits. Verify Git identity per AGENTS.md. Do not deploy intermediate commits.

## Review Focus

1. Concurrent callbacks consume a login transaction once even across tabs (3).
2. A hidden polling tab cannot keep an idle session alive (2, 5).
3. An in-flight export or late response after logout cannot repopulate the UI (5).
4. Rotating one installation leaves other clients working, including after registry replacement (4, 8).
5. At 320 CSS pixels and 200% zoom a denied user can still switch accounts (6, 7).

---

## File map and execution

Paths below use S = `apps/server/src`, W = `apps/web/src`, H = `deploy/home-dev`. New S/auth modules own config, sessions, Google, credentials and enforcement respectively. W/api owns session-aware transport. S/auth/login.ts owns the only anonymous document and assets. H owns installation and probes. The skill owns its own transport.

Use one integrated plan because both listeners, the console and existing clients must switch together. Tasks 2–4 can proceed independently after task 1. Task 8 can start after task 4. Tasks 5–7 and 9–10 must agree on the route contract before task 11.

Run from repository root with Node 22 first on PATH (on this Mac `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`). Verify `node -v` and `pnpm -v`. Record baseline `pnpm test`. Expand paths before use. V below means `pnpm exec vitest run --config vitest.workspace.ts`. For each commit stage only listed changes and corresponding fixture updates, check `git diff --cached --check`, then commit by path. Keep operational evidence outside Git.

### Task 1. Explicit deployment profiles

**Files:** S/config.ts, S/main.ts, S/runtime.ts, S/auth/config.ts (new), H/compose.yaml, H/preflight.sh, deploy/{standalone,preview}/compose.yaml, S/config.test.ts

**Interfaces:** `loadAuth(env: NodeJS.ProcessEnv): AuthConfig where AuthConfig = {mode:'local'} | {mode:'google', domain:string, clientId:string, clientSecret:string, registryPath:string, sessionPath:string}`

- [ ] Write the failing test “rejects implicit local mode” with `expect(() => loadAuth({})).toThrow()`.
- [ ] Run `V apps/server/src/config.test.ts`. Confirm failure at the new assertion or missing interface.
- [ ] Require ERROR_HUB_AUTH_MODE. Validate private HTTPS origin and protected Google configuration for google. Hardcode google in Home Dev Compose and reject overrides in preflight. Set local explicitly for loopback starter, preview and synthetic fixtures. Verify absent, partial and malformed inputs fail before serving. Keep credentials out of validation errors.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: explicit deployment profiles`.

### Task 2. Session lifecycle

**Files:** S/auth/sessions.ts and S/auth/sessions.test.ts (new), S/runtime-shutdown.test.ts, H/backup.sh, scripts/admin/revoke-sessions.mjs (new)

**Interfaces:** `openSessions(path:string, now:()=>number): Sessions with issue(issuer:string,sub:string):string, read(id:string):Human|null, touch(id:string):void, revoke(id:string):void, revokeSubject(id:string):void, clear():void, close():void. Human = {kind:'human',issuer:string,sub:string}`

- [ ] Write the failing test “expires after seven idle days despite polling” with `clock.advance(7 * 86400000); expect(store.read(id)).toBeNull()`.
- [ ] Run `V apps/server/src/auth/sessions.test.ts`. Confirm failure at the new assertion or missing interface.
- [ ] Generate 32 random bytes per session. Persist SHA-256 digest, issuer, sub, created and last-active milliseconds only. Reads never touch. Reject at either boundary including 30 days with activity. Test just before expiry, same-subject revocation across devices, different issuer isolation and restart. Purge hourly and on startup, close timer and DB on shutdown. Keep DB and sidecars outside backup roots. Test host-only clear against the live store.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: session lifecycle`.

### Task 3. Google login transaction

**Files:** S/auth/google.ts, S/auth/google.test.ts (new), apps/server/package.json, pnpm-lock.yaml

**Interfaces:** `createGoogle(config:Extract<AuthConfig,{mode:'google'}>, origin:URL): GoogleLogin with begin(next:string):Promise<{url:URL,binding:string}>, finish(callback:URL,binding:string):Promise<{human:Human,next:string}>`

- [ ] Write the failing test “allows only one callback per transaction” with `expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)`.
- [ ] Run `V apps/server/src/auth/google.test.ts`. Confirm failure at the new assertion or missing interface.
- [ ] Pin a compatible openid-client 6 patch. Use lazy Google discovery, code flow, S256, openid email, nonce and random state bound to an HttpOnly Secure SameSite=Lax __Host- transaction cookie. Bound pending transactions in memory for 600 seconds. Consume atomically before exchange. Test with synthetic signed responses, invalid signature, issuer, aud/azp, exp, nonce, binding, blank sub, unverified email, absent or different hd, cancellation and timeout. Match signed hd exactly. Store only validated relative console destinations, reject schemes, encoded separators and auth loops. No persistent Google tokens.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: google login transaction`.

### Task 4. Machine credential registry

**Files:** S/auth/machines.ts, S/auth/machines.test.ts, scripts/admin/issue-machine.mjs, scripts/admin/issue-machine.test.mjs (new)

**Interfaces:** `openRegistry(path:string): {verify(token:string):Machine|null,reload():void}. Machine = {kind:'machine',id:string,client:'skill'|'monitor'|'probe'|'worker'|'dev'}`

- [ ] Write the failing test “revokes only the retired digest” with `expect([oldMac,newMac,home].map(t => !!registry.verify(t))).toEqual([false,true,true])`.
- [ ] Run `V apps/server/src/auth/machines.test.ts && pnpm test:admin`. Confirm failure at the new assertion or missing interface.
- [ ] Issue independent 32-byte random base64url tokens into new 0600 files under owner-only directories. Export only id, client and digest to protected registry. Validate file ownership, reject symlinks, malformed entries and duplicate digests. Allow overlap by ID. Mount parent read-only, atomically replace registry, reload on change before next verification, deny machines on invalid reload. Test no raw tokens in stdout or errors.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: machine credential registry`.

### Task 5. Private request enforcement and browser transport

**Files:** S/private-app.ts, S/api/{private-request-guard,projects}.ts, S/runtime.ts, S/static-ui.ts, S/auth/{guard,guard.test,login}.ts (new), W/api/session.ts (new), W/api/client.ts, W/main.tsx, W/app.tsx, W/use-queue-refresh.ts, W/main.test.tsx

**Interfaces:** `installAuth(app:FastifyInstance, auth:AuthRuntime):void using sessions, GoogleLogin, registry and listener 'operator'|'worker'. createSessionFetch(onExpired:()=>void):typeof fetch for createApiClient`

- [ ] Write the failing test “denies unauthorized issue reads” with `expect((await app.inject({url:'/api/operator/issues',headers:validHost})).statusCode).toBe(401)`.
- [ ] Run `V apps/server/src/auth/guard.test.ts apps/web/src/main.test.tsx`. Confirm failure at the new assertion or missing interface.
- [ ] Register after Host guard before routes. Apply the route table below. Supply a minimal functional login document in S/auth/login.ts with the task 6 signature for redirects and recovery until task 6 styles it. Implement session endpoints and inject verified identity. Test missing, mixed and invalid credentials, wrong Origin, CSRF, unknown routes, worker isolation, static files and downloads. Distinguish JSON 401 from 403. Wire shared fetch with memory-only CSRF and same-origin requests. On logout or 401 abort active requests, discard stale results, clear private state across tabs and reload login without retrying writes. Test late response, polling, both logout buttons and preserved If-Match.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: private request enforcement and browser transport`.

### Route contract for tasks 3–6

- Operator anonymous GET /login, exact login assets, /auth/google/start and /auth/google/callback only. Redirect unauthenticated HTML navigation to login. Default destination is the existing issue list. Return 303 from callback to remove the query, set Referrer-Policy no-referrer, clear transaction cookie. Never log query strings. All private responses use no-store.
- Successful login sets fresh __Host-sentrybox with Secure, HttpOnly, SameSite=Lax, Path=/ and 30-day maximum. GET /auth/session returns {mode:'google',csrf:string} or {mode:'local'} for explicit local mode. Use a session-bound random CSRF value in memory, shared by tabs for that session and recreated on bootstrap if missing. Require exact Origin, JSON and X-CSRF-Token on cookie writes including POST /auth/activity, /auth/logout and /auth/logout-all (204). Send activity only on trusted visible interaction, throttled to once per minute. Logout clears cookie, logout-all revokes issuer + sub. Existing sessions remain valid after domain removal until expiry or revocation.
- Humans retain all operator functions. Skill allowlist by registered route and method only: GET /api/projects (items with slug and enabled only), /api/operator/issues, /api/export, /api/issues/:id and POST /api/issues/:id/resolve. Test 403 for provisioning, retry, reopen and delete. Retain all validators.
- Monitor GET /health/ready and /metrics, deployment probe GET /health/live and /health/ready on required listeners with distinct IDs. Worker credentials only on worker listener for existing project-scoped Sentry reads. Dev credentials only for registered read-only /api GET and supported HEAD routes on operator listener. Machine clients never obtain a browser session. Keep public routes separate.

### Task 6. Responsive login and recovery

**Files:** S/auth/login.ts (new), S/private-app.ts, apps/web/e2e/login.spec.ts and apps/web/e2e/login-server.mjs (new), apps/web/playwright.config.ts

**Interfaces:** `renderLogin(state:'start'|'denied'|'expired'|'unavailable',next:string):string. Use production renderer via a test-only loopback fixture server`

- [ ] Write the failing test “keeps account switch reachable after denial” with `await expect(page.getByRole('link',{name:'Use another account'})).toBeVisible()`.
- [ ] Run `pnpm --filter @sentrybox/web exec playwright test login.spec.ts --project=chromium`. Confirm failure at the new assertion or missing interface.
- [ ] Render English Sign in with Google using existing console styling and accessible focus. Use account selection on retry, generic denial, expiry and outage with retry action. No private app shell before authentication. Test 320×568, 390×844, 1440×900, both themes, keyboard and touch, no horizontal overflow, no alert data, preserved deep link. Add a WebKit project scoped to login.spec.ts. Capture synthetic renders for task 7.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: responsive login and recovery`.

### Task 7. Gemini UX review before release

**Input and output:** Task 6 renders and interaction results → private review record keyed by commit and viewport. Changes belong to the same files as task 6.

- [ ] Run task 6 in Chromium and repeat with `--project=webkit` with mobile touch emulation and desktop keyboard. Verify desktop Chrome at 200% zoom manually. Check focus order, tab/Enter, readable contrast, touch targets, wrapping, visibility of the primary action and recovery without horizontal scroll. Separate emulation from physical-device observations.
- [ ] Inspect synthetic screenshots of start, denied, expired and unavailable states in both themes for phone and desktop. Remove metadata identifying local infrastructure. Exclude real Google screens, accounts, browser chrome, credentials and alert content.
- [ ] Follow gemini-review via Computer Use in the Gemini app. Start a fresh chat, verify selected deep reasoning option and attached renders. Supply sanitized interaction results. Ask “Review phone and desktop separately. Can a returning operator identify SentryBox, sign in, understand denial and recover with another account? Cite screen, severity, impact and most important fix for each finding. Distinguish observed behavior from inference.” Wait for completion.
- [ ] Reproduce each material finding against the same revision. Record accepted and rejected findings with evidence. For confirmed defects add a failing regression where feasible, fix, rerun task 6 and commit only affected files.
- [ ] Submit final changed renders for a second Gemini pass on both layouts. Require no unresolved blockers to login or recovery. Report model, reasoning level, revision, viewports, findings and retest. If Gemini fails follow the skill immediately with an independent internal reviewer using the same materials. Identify the actual reviewer and report Gemini as incomplete in that case.

### Task 8. Skill transport on both hosts

**Files:** skills/sentrybox-events/scripts/events.py, skills/sentrybox-events/SKILL.md, test/skills/test_sentrybox_events.py

**Interfaces:** `Keep request(origin, route, validator=None) returning bytes. Add read_token() -> str`

- [ ] Write the failing test “sends bearer only through curl stdin” with `self.assertNotIn(token, repr(run.call_args.args))`.
- [ ] Run `python3 -m unittest discover -s test/skills`. Confirm failure at the new assertion or missing interface.
- [ ] Use ~/.config/sentrybox-events/token, 0600 regular file, 0700 parent, matching owner, no symlinks. Validate format, use curl -q --header @- with stdin, reject redirects and nonconfigured origins. Verify stdin contains exactly one bearer header and errors reveal no secrets. Test projects, export, resolve with Origin and If-Match, stale snapshot, partial groups and no anonymous retry. Document rotation and explicit resolve instruction.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: skill transport on both hosts`.

### Task 9. Read-only development proxy

**Files:** apps/web/vite.config.ts, apps/web/src/api/dev-proxy.test.ts (new), W/main.tsx, README.md

**Interfaces:** `configureReadProxy(target:URL,tokenPath:string):Plugin. Use existing SENTRYBOX_DEV_API_TARGET and protected server-only token file`

- [ ] Write the failing test “rejects mutations before forwarding” with `expect(upstreamRequests).toHaveLength(0)`.
- [ ] Run `V apps/web/src/api/dev-proxy.test.ts`. Confirm failure at the new assertion or missing interface.
- [ ] Bind 127.0.0.1:4173, validate local Host and Origin before stripping inbound auth, cookies and Origin. Require exact pinned HTTPS target from protected settings, insert dev bearer server-side, refuse redirects. Test wrong target, cross-origin, direct API mutation denial and no token in bundle. Bypass session bootstrap only in existing fixture and read-only builds.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: read-only development proxy`.

### Task 10. Deployment consumers and recovery

**Files:** H/{compose.yaml,common.sh,runtime.sh,monitor.sh,verify-container.sh,wait-worker-endpoint.sh,production-project.sh,configure-tailscale.sh,rollback.sh}, H/auth-probes.test.mjs (new), apps/server/test/e2e/{fixtures,error-hub.test}.ts, docs/examples/intexuraos-home-dev/runbooks/{network-exposure,backup-and-recovery}.md, docs/examples/standalone/README.md

**Interfaces:** `Protected per-service header files for curl via --header @file. Compose healthcheck reads its own mounted token inside Node. Existing worker relay remains TLS transport`

- [ ] Write the failing test “keeps probe credentials out of process arguments” with `assert.equal(argv.join(' ').includes(testToken), false)`.
- [ ] Run `pnpm test:ops && pnpm test:integration`. Confirm failure at the new assertion or missing interface.
- [ ] Inventory all private consumers including dashboards, scripts, MCP and worker startup checks. Map each to listener, method, service ID and acceptance probe. Verify actual clients support the credential before enforcement. Keep worker export unavailable. Test authenticated readiness, failed credentials, public liveness, backup exclusion, starter loopback and rollback isolation. Document upgrade, Google outage, domain offboarding, emergency clear and local recovery. Block cutover for any unmigrated dependency.
- [ ] Repeat the command above. Require all listed cases to pass.
- [ ] Commit this task by path with message `auth: deployment consumers and recovery`.

### Task 11. Google and host preparation

**Inputs:** Reviewed build, protected configuration schema from tasks 1–4, consumer inventory from task 10. **Output:** Verified private configuration and staged clients, no live switch.

- [ ] Check the installed secrets policy hash and revision against provenance and AGENTS.md. Read the private deployment procedure. Confirm file owners, permissions and snapshot enrollment. Keep new files local unless enrolled via reviewed manifest migration. Stop dependent actions on denied access.
- [ ] In Google Chrome via Computer Use verify the owner's intended Workspace account using existing sign-in. Use browser-managed sign-in without revealing credentials. Pause for owner-only challenges. Check existing resources before creating one dedicated SentryBox project. Record its ID privately for retries.
- [ ] Configure Google Auth Platform branding, support contact, Internal audience when available, openid and email only. Create one Web client with exactly the configured Tailscale HTTPS origin including :8443 plus /auth/google/callback. Verify saved redirect and audience. If rejected, stop cutover and evaluate a privately routed owned HTTPS name. No public callback or new IAM grants.
- [ ] Import the protected client download directly into private settings without displaying values. Set the exact owner-approved Workspace domain from the decision in chat. Verify the signed hd value matches on real acceptance. If secure transfer is unavailable stop credential handling. Preserve the client ID for repeat runs.
- [ ] Generate distinct skill tokens on Mac and Home Dev using task 4. Stage only digests and IDs server-side. Install the matching skill revision on both hosts, verify file modes and compare script hashes. Stage separate service credentials for each task 10 consumer and optional proxy using protected channels. Verify registry reload with synthetic rotation.
- [ ] For enrolled configuration follow the approved capture, validate, publish and verify procedure using an explicit numeric base. Record only version and validation status. Never include session state.

### Task 12. Rehearsal, cutover and rollback

**Inputs:** Immutable reviewed image, task 7 evidence, staged configuration. **Output:** Private acceptance report with build digest, pass/fail per check, revocation results and remaining gaps.

- [ ] Run `pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build`, tasks 6 and 8, `pnpm test:integration`, `pnpm --filter @sentrybox/web e2e` and `pnpm test:starter` in compatible environments. Require green results. Have a separate agent review the actual diff and verify final fixes before rollout.
- [ ] Rehearse on isolated storage with synthetic data, mock OIDC and production routing. Test both listeners, cold start, Google outage, missing configuration, restart, backup and emergency revocation. Prove a failed candidate leaves private ingress closed and public intake operational. Confirm no secrets in logs or traces.
- [ ] In a maintenance window restrict operator and worker ingress to acceptance paths. Keep current intake running. Route the exact registered private origin to the candidate for real Google acceptance before opening access. Disable traces and screenshots. Verify login, deep link, downloads, operator action on test data, logout and logout-all across two sessions. Confirm API 401 after logout.
- [ ] Switch prepared consumers together. Verify Docker healthy, authenticated probes, metrics, monitoring, dashboard, MCP and worker allowed project read plus denied other project. Confirm public SDK receipt through the existing synthetic check. Test unauthorized private access remains closed.
- [ ] On each host use the installed skill against its own disposable mapped project. Run projects, read, export, induce a controlled stale snapshot and verify refusal. Re-read and resolve only the designated synthetic group under explicit test authorization. Verify history retained. Rotate one token at a time, require old 401, replacement 200 and uninterrupted access on the other host.
- [ ] Restore normal Tailscale-only access only after all required checks pass. On failure close private and worker ingress first, revert image and client configuration using H/rollback.sh under isolation, verify public intake and keep private routes closed until authenticated acceptance passes. Never restore revoked credentials or backed-up sessions.
- [ ] Report actual deployment state, UX reviewer and evidence, tests, client versions, residual risks and rollback status without private values. Domain removal requires emergency session invalidation if immediate cutoff is needed.
