# Private operator authentication

Design for review · 20 December 2026

## Product decisions and boundaries

Keep the operator origin on Tailscale HTTPS. Anyone authenticated by Google as a member of the one configured Workspace domain has full operator access across all projects, including future projects. No invitations, first-user bootstrap, local passwords, user table, roles, permissions editor or admin panel. Existing safety checks, deployment gates and availability of features still apply. Public SDK ingest retains its separate listener and DSN checks.

Use a single request identity boundary in Fastify. Human identity is Google issuer and subject. Machine identity is a stable service or installation ID. Route handlers receive a verified identity, never credentials. A future policy can replace the full-access human decision at that boundary. No configurable grants today.

## Approaches

Choose application-managed Google sign-in. A Google proxy in front of the console would still require an API identity contract for native clients and automation. Keep Tailscale for reachability. Node identity alone cannot distinguish the skill from other clients on the node. Choose separate opaque bearer tokens for the two skill installations. Signed short-lived machine credentials would add issuance and renewal infrastructure for two hosts. A copied bearer token works from another reachable host until revoked.

## Web and Google configuration

During implementation use Computer Use in Google Chrome with the owner's existing Google account and browser sign-in. Create one dedicated GCP project, configure Google Auth Platform branding, audience and a Web client. Prefer Internal when available. Always enforce the domain on the server. Request only openid and email. Register exactly the configured private HTTPS origin including its port plus /auth/google/callback. Prove Google accepts this URI and a browser on the tailnet can follow the redirect before cutover. If rejected, stop cutover and evaluate an owned HTTPS name with private routing. Never expose the callback through public ingest. Keep domain, IDs and credentials in private deployment configuration. Transfer client secrets via protected download and importer without displaying values. Follow Home Dev policy and verify its provenance before handling secrets.

Unauthenticated navigation shows an English “Sign in with Google” page. Allow only login assets, start and callback anonymously on the operator listener. Save a validated same-origin relative destination server-side, defaulting to the issue list. Never replay a mutation. Use a maintained OIDC library, authorization code flow, PKCE S256, single-use state bound to the browser and nonce with a ten-minute transaction lifetime. Validate signature, issuer, audience, authorized party where applicable, expiry, nonce, subject, verified email and exact signed hd claim against the configured domain. Reject absent hd, suffix matches and unrelated accounts even if the email looks right. Show a generic denial and account switch option. Strip callback parameters immediately via redirect. No Google refresh tokens or persistent Google access tokens.

Issue a new opaque random session ID in a Secure, HttpOnly, SameSite=Lax, Path=/ __Host- cookie. Store only its digest, subject, issuer and timestamps in a separate local SQLite session store excluded from backups. Expire after seven idle days or thirty days absolute. Background polling must not extend idle time. Clean expired records periodically. POST logout and logout-all invalidate this session or all sessions for this subject and clear local state. Require same-origin and CSRF token for cookie mutations, retain existing JSON and validator checks. Private responses use no-store. On 401 clear cached data and show login. API callers receive JSON 401 for missing or invalid credentials, 403 for disallowed operations. Reject mixed authentication. Never log cookies, auth headers, codes, callback queries or payloads.

Domain removal is checked at sign-in. Existing sessions can survive until expiry. Provide a host-only command to invalidate all sessions immediately for emergency response. Google outages prevent new logins while local sessions, machines and intake continue independently.

## Automation and other consumers

Enforce authentication before serving private data, downloads, static UI, /api including Sentry compatibility routes, metrics and health. Retain Host and Origin protections. Use explicit listener and route registration with fixed method and route contracts. Unknown operations deny machine access.

- Mac and Home Dev each receive an independent 256-bit random token. Store digests with installation IDs in protected server configuration. Each skill reads only its own owner-only 0600 token file under ~/.config/sentrybox-events/ in a 0700 directory. Pass Authorization to curl via stdin, never argv. Pin the configured HTTPS origin and refuse redirects. No fallback to anonymous or browser sessions.
- Allow GET /api/projects (safe catalogue fields only), /api/operator/issues, /api/export, /api/issues/:id and POST /api/issues/:id/resolve across all projects. No provisioning, DSN management, deletion, reopening, retry or other writes. Preserve explicit user instruction, repository mapping, snapshot, whole-group validation, If-Match and conflict reread in the skill. A token holder can directly resolve groups. Human instruction is a skill rule.
- Provision independent service credentials for monitoring and deployment probes restricted to their required health and metrics routes. Inventory scripts, smoke checks, development proxy, dashboards and MCP clients before enforcement. Keep worker listener isolated with its existing project restriction and dedicated service authentication for required reads only. Never reuse either skill token. Verify actual consumer capabilities and migrate each before switching.
- Rotate by staging a second digest for the same installation, installing the replacement securely, verifying it and retiring the former digest. Support immediate revocation by removing a digest and reloading the registry. Verify rejection without disturbing other identities. Keep runtime files local and independent of cloud startup. Follow the private deployment procedure for any enrolled configuration.

## Deployment compatibility

Require the authenticated profile explicitly in Home Dev deployment validation, startup and release probes. Reject missing or inconsistent settings. The standalone starter and synthetic demo retain their existing trust model via an explicit separate local profile. Keep the starter operator port published only on host loopback and verify isolation in Compose tests. Document the required profile selection for upgrades. Never select local mode from a request, failed Google configuration or missing settings.

Preserve the optional read-only development proxy. Use a separate revocable service token limited by the API to the existing proxy read routes. Load it server-side from a protected file, pin the approved upstream, reject redirects, bind locally and enforce local Host and Origin checks. Strip inbound credentials. Never expose the token to frontend code. Test that mutations fail even with this credential. Use synthetic data for local writes.

## Deferred work and verification

No activity history in this release. Existing delivery records stay intact. A reliable actor history would require new storage, coverage across mutations and retention decisions. Limit new diagnostics to sanitized operational errors.

Reserve platform-specific clients in the same project conceptually. When mobile ships use system-browser Google sign-in with PKCE and server verification for explicitly registered client audiences, the same domain check and a revocable first-party session. No mobile endpoints, client registration or shared web secret in this release.

Test with synthetic identities and isolated fixtures before live acceptance. Cover invalid claims, replay, external redirects, expiry boundaries, both logout modes, CSRF, anonymous deep links and API calls, both listeners, cross-project worker isolation and forbidden machine actions. Exercise both installed skills against a disposable issue each, including conflict and verified resolution. Verify monitoring, deployment probes, public SDK intake, console downloads and operator actions. Confirm revocation separately per host and inspect sanitized logs. Require real Google login on the private origin.

Stage configuration and clients first, then switch together in a maintenance window. Missing authentication configuration must keep private access closed. Preserve intake availability. If cutover fails, restrict operator ingress before reverting, keep it closed until authenticated access passes again. Update deployment, recovery, local development and skill documentation. No authentication bypass on Home Dev.
