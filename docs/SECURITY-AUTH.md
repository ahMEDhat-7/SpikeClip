# Security, Better Auth & Authorization

## 1. Authentication decision

Better Auth (`better-auth@1.7.30`) is the authentication framework, implemented in the API workspace.

**Implemented boundary** (source of truth: `apps/api/src/infrastructure/auth/`):

| Concern | Implementation |
|---|---|
| Configuration | `better-auth.config.ts` — Prisma adapter over the existing `User` table, `basePath: "/api/auth"`, `baseURL: FRONTEND_URL` |
| HTTP surface | Mounted once in `main.ts`: `app.use("/api/auth", toNodeHandler(auth))`, registered after the v1 body-cap middleware and before Nest's JSON parsers |
| Session cookie | `better-auth.session_token` (prefix pinned by `advanced.cookiePrefix: "better-auth"`), httpOnly, `Path=/`, `SameSite=Lax`, 7-day expiry, 5-minute cookie cache |
| Request authentication | `better-auth.guard.ts` — the single global `APP_GUARD`; resolves the session with `auth.api.getSession({ headers })` and sets `req.user = { userId, email }` |
| Public routes | `public.decorator.ts` — `@Public()` sets `IS_PUBLIC_KEY`; only explicitly marked handlers bypass the guard |
| Profile / quota | `me.controller.ts` — `GET`/`PATCH /api/me` (Better Auth has no plan, quota or usage concept) |
| Web cookie contract | `apps/web/src/lib/session-cookie.ts` (`SESSION_COOKIE_NAME`) used by the edge `middleware.ts` and the `/api` proxy |

Guard order in `app.module.ts`: `ThrottlerGuard` → `BetterAuthGuard` → `RolesGuard`.

### Rate limits (fixed in C7, audit S-8)

Two independent limiters cover different surfaces:

- **Nest `ThrottlerGuard`** (all `/api/*` except `/api/auth/*`): a single
  tier of **100 requests/min per route per IP** (`ThrottlerModule.forRoot`
  entry named `default` — the name matters: `@Throttle({ default: … })`
  overrides and `@SkipThrottle()` bind by entry name). Per-route overrides:
  studio upload/generate 30 and 15/min, job create/process 20/min, job
  export 10/min; the Stripe webhook is `@SkipThrottle()` (Stripe drops
  events on 429). Until C7 the entries were named `global`+`auth`, so both
  tiers applied to every route (effective 20/min everywhere) while every
  override above was silently inert — regression-tested in the `health`,
  `jobs` and `payments` e2e suites.
- **Better Auth's built-in limiter** (`/api/auth/*` only — Express middleware,
  never reaches the Nest guard): enabled automatically when
  `NODE_ENV=production` (`rateLimit.enabled ?? isProduction`); defaults are
  100 requests/10 s general and **3 requests/10 s on sign-in, sign-up,
  change-password and change-email**, 3/60 s on password-reset and
  verification-email sends. Memory-backed (no `secondaryStorage`), so it is
  per-process — acceptable at one API process; revisit if the API is ever
  scaled to multiple replicas behind a plain IP.

Authentication is not authorization:

- Authentication: who is the user? — resolved by `BetterAuthGuard`.
- Authorization: what can this user do? — `RolesGuard` and service-level checks.
- Tenant isolation / resource ownership: enforced in repository and service queries, never inferred from the cookie.

Never log the session cookie, tokens, passwords or OAuth secrets.

## 2. Capabilities

P0 — delivered:
- Email/password registration and sign-in (`/api/auth/sign-up/email`, `/api/auth/sign-in/email`), minimum 8 characters.
- Session creation, expiry and sign-out (`/api/auth/sign-out`), which revokes the session row server-side.
- Google sign-in through Better Auth's social provider, configured only when `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are present; started by `POST /api/auth/sign-in/social`.
- Server-side session validation on every guarded request.
- **Email delivery (C2)**: verification and password-reset emails are sent
  through the `EmailProvider` port; invitation emails through the same port.
  Verification is enforced (`requireEmailVerification`) only when a real
  transport exists (`RESEND_API_KEY` set), so enforcement and delivery can
  never disagree.

P0 — not yet delivered:
- Session listing/revocation UI.

P1:
- Organization/team support, invitations, role-based access.
- Passkeys and/or MFA based on security/product priorities.
- Admin session management.

P2:
- Enterprise SSO/SAML if needed.

Do not implement every Better Auth plugin by default. Select only capabilities with explicit product requirements and supported delivery infrastructure.

## 3. Integration architecture

As built:

- Better Auth lives in `apps/api` (not a shared package). Next.js never talks to it directly: the browser calls same-origin `/api/*`, and `apps/web/src/app/api/[...path]/route.ts` proxies to the API.
- The proxy forwards `set-cookie` with `append()` (never `set()`), because Better Auth issues several cookies per response and `Headers.set()` would silently drop the session cookie.
- The proxy and the edge middleware require the session cookie before forwarding non-public routes, so a request without a session never reaches the API.
- `NestJS` authenticates requests in `BetterAuthGuard` by calling `auth.api.getSession` with the raw request headers (converted with `fromNodeHeaders`).
- Domain data stays behind NestJS services; Better Auth only owns its auth tables (`Session`, `Account`, `Verification`) plus the shared `User` row.
- The community `@thallesp/nestjs-better-auth` adapter was evaluated and **not** used: it is ESM-only (the API compiles to CommonJS), forces `bodyParser: false`, and installs its own global guard. The official server API from a NestJS guard is the supported shape.

### Guard concept (as implemented)

```ts
const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
if (!session?.user) throw new UnauthorizedException();
request.user = { userId: session.user.id, email: session.user.email };
```

`req.user` keeps the exact shape the previous passport JWT strategy produced, so downstream routes and services did not change.

### Email delivery — implemented (C2, FR-001 / FR-002)

One port, two transports (`apps/api/src/infrastructure/email/`):

- `EMAIL_PROVIDER` (DI token) → `ResendEmailProvider` when `RESEND_API_KEY`
  is set, `LogEmailProvider` otherwise. The Better Auth config is module-level
  (outside DI), so it calls the same `createEmailProvider()` factory — one
  selection rule for both consumers.
- **Resend transport**: `POST https://api.resend.com/emails` with bearer auth,
  a bounded `EMAIL_TIMEOUT_MS` (default 10 s), and a zod-validated `{ id }`
  response. Errors carry the HTTP status and provider message but never the
  API key (not even truncated).
- **Log transport**: captures into a bounded (100-message) in-process outbox
  (`LOG_EMAIL_OUTBOX`) and logs — this is what the FR-001 e2e tests read to
  drive the real verification/reset links back through Better Auth.

Wiring:

- Better Auth `emailVerification.sendVerificationEmail` and
  `emailAndPassword.sendResetPassword` send through the port; delivery
  failures are logged at error level and never fail sign-up or reset.
- `requireEmailVerification: Boolean(RESEND_API_KEY)` — enforced in
  production, frictionless in dev/test where the log transport runs.
- Organization invitations send the `inviteUrl` through the same port,
  **fail-open**: the invitation row already exists and the inviter holds the
  link, so an email outage is logged but never rolls back the invitation.

## 4. Database adapter

- Adapter: `prismaAdapter(prisma, { provider: "postgresql" })` against the repository's existing Prisma/PostgreSQL stack (Prisma 6.19, PostgreSQL 18).
- Migration: `apps/api/prisma/migrations/20261214143528_add_better_auth/migration.sql` — additive only: `emailVerified` and `image` columns on `User`, plus `Session`, `Account`, `Verification` tables and their indexes/FKs (`ON DELETE CASCADE`). Existing user IDs, and therefore `Job` / `Project` / `YoutubeConnection` foreign keys, are untouched.
- Better Auth does **not** hash session tokens; the token is stored and looked up as issued. Tokens are therefore treated as bearer secrets: httpOnly cookie, revoked on sign-out, never logged.
- Review generated migrations before applying to production.

## 5. Session and cookie requirements

- HttpOnly, `SameSite=Lax`, `Path=/` cookies issued by Better Auth (secure flag follows `baseURL` scheme — HTTPS in production).
- `baseURL` = `FRONTEND_URL`; `trustedOrigins` from `ALLOWED_ORIGINS`. Better Auth's origin check rejects cookie-bearing state-changing requests from untrusted origins (CSRF).
- 7-day session lifetime, 24-hour update age, 5-minute cookie cache — aligned with the previous 7-day JWT.
- No token storage in localStorage: the session exists only as a cookie.
- Rotate/revoke sessions after sensitive account events (`sign-out` deletes the `Session` row).
- Never log cookies, tokens or OAuth secrets.

### Testing the boundary

`apps/api/test/session.helper.ts` mints a real `Session` row and returns the `better-auth.session_token` cookie; `auth.e2e-spec.ts` exercises the mounted Better Auth handler end-to-end (sign-up → profile, forged cookie → 401, sign-out → revoked, cross-user profile write rejected). `source-rights.e2e-spec.ts` and `v1.e2e-spec.ts` use the same helper for tenant-isolation assertions. Jest transpiles Better Auth's ESM-only output because Jest 29's CommonJS runtime cannot `require()` ES modules (see `transformIgnorePatterns` in `apps/api/test/jest-e2e.js`).


## 6. Authorization model

Organization roles — **implemented (B5)**. The matrix lives in
`packages/shared/src/organization/roles.ts` (`hasCapability`) so the API
enforces it server-side and the web app renders from the exact same rules.
The browser is never the authority: a hidden button is UX, the service call
behind it is the check.

- `owner`
- `admin`
- `editor`
- `viewer`

Permission matrix (FR-002). The original proposal marked several cells
"Configurable"; no per-organization policy store exists yet, so each resolves
to the conservative (narrower) value, recorded explicitly in `roles.ts`:

| Capability | Owner | Admin | Editor | Viewer |
|---|---:|---:|---:|---:|
| View projects | Yes | Yes | Yes | Yes |
| Create projects | Yes | Yes | Yes | No |
| Edit project settings | Yes | Yes | Yes | No |
| Edit clips/EDL | Yes | Yes | Yes | No |
| Export/download | Yes | Yes | Yes | Yes (was "Configurable") |
| Manage brand kits | Yes | Yes | No (was "Configurable") | No |
| Rename organization | Yes | Yes | No | No |
| Invite members | Yes | Yes | No | No |
| Change roles | Yes | No (was "Configurable") | No | No |
| Remove members | Yes | Yes (editors/viewers only) | No | No |
| Delete organization | Yes | No | No | No |

Enforcement rules (all server-side, `OrganizationService` /
`ProjectAccessService`):

- **Personal projects**: the creator holds every capability on them.
- **Organization projects**: governed by the caller's membership role in the
  owning organization — including for the project's creator, so demoting or
  removing someone really does revoke their access to work they created.
- **Non-members get 404, never 403**: organization and project IDs are not
  probeable. Members without the capability get 403.
- **Last-owner protection**: the final owner can be neither demoted nor
  removed (a `409` prompts promoting someone else first).
- **Admin boundaries**: an admin may remove editors and viewers only, never
  another admin or the owner; role changes are owner-only.
- **Invitations are token-based** (no email delivery provider yet, PRD §16):
  the 24-byte random token exists in plaintext only in the create response
  (`inviteUrl`, 7-day expiry); PostgreSQL stores only its SHA-256 digest, and
  lookup hashes the presented token before querying. The token is never
  returned by any read; acceptance and rejection happen by token, and each
  token is single-use. Because there
  is no email provider, whoever presents the link while signed in joins the
  organization; this accepted risk is tracked with the email-provider
  decision (PRD §16).
- **Organization deletion** (owner-only) transfers the organization's
  projects to the deleting owner's personal workspace *before* the row is
  removed — members and invitations cascade away, work is never deleted with
  the workspace (FR-002 retention behavior).
- Accepting an invitation never changes a role the member already holds.

Project-scoped services (project, source, scene, clip, content-map, export
package, project export) all delegate to `ProjectAccessService` — there are
no inline `project.userId !== userId` checks left in the request path.

## 7. Existing account migration — status and open gaps

Delivered:
1. Inspected the legacy auth path (passport JWT cookie `access_token` + Google OAuth strategy) before replacing it.
2. **User IDs preserved**: Better Auth was merged onto the existing `User` table instead of adopting its default schema, so `Job`, `Project` and `YoutubeConnection` foreign keys keep resolving.
3. The legacy passport Google OAuth code (`auth.controller.ts`, `jwt.strategy.ts`, `google-auth.guard.ts`, `strategies/`) was deleted only after verifying it was dead: `YoutubeDirectApiService.setTokenProvider()` has no caller, so nothing reachable depended on it.
4. Old `access_token` cookies are simply ignored now (they fail session lookup → 401); users sign in again.

Open gaps (must be closed before they affect users):
1. **Pre-existing Google users have no `Account` rows**, so their Google identity no longer resolves to a user record. Decide: backfill `Account` rows from the legacy `oauthProvider`/`oauthProviderId` columns, or require those users to set a password / reauthenticate. Test duplicate email and account-linking behavior either way.
2. **YouTube acquisition tokens — implemented in the current integration pass**: `POST /api/youtube/connect` uses Better Auth account linking to request YouTube Data API read and Analytics read scopes incrementally; the callback creates/refreshes the user's `YoutubeConnection`. Better Auth encrypts stored OAuth tokens (`account.encryptOAuthTokens: true`), and API calls select the local Better Auth account row by `userId` + `providerId`, then use Better Auth's `getAccessToken` / `refreshToken` APIs. Upload enumeration uses the channel's uploads playlist (`channels.list` → `playlistItems.list` → batched `videos.list`) rather than high-cost `search.list`. No public-data fallback is used for private channel operations; missing consent returns a reconnect/permission error.
3. Email verification and password reset stay disabled until an email provider is chosen; when enabled, never assume password hashes are compatible — use a secure reset flow, never copy credentials.
4. Invalidate any surviving legacy sessions once the backfill decision is made, and document the rollback plan.

## 8. Content rights and acceptable use

- Require explicit user assertion of ownership or permission before acquisition.
- Store assertion timestamp, actor and policy version.
- Do not imply that a public URL grants derivative-work rights.
- Do not bypass DRM, paywalls or access controls.
- Provide a takedown/contact process.
- Keep acquisition provider adapters compliant with current platform terms.
- Preserve provenance for source and derivatives.

## 9. Media processing security

- Run FFmpeg and media parsers with least privilege.
- Use isolated workers/containers.
- Limit CPU, memory, disk, file count and execution time.
- Do not execute user-supplied shell/filter expressions.
- Validate file types by content, not extension alone.
- Restrict network access from media workers.
- Defend against SSRF in URL ingestion.
- Store uploads outside public web roots.
- Scan or sandbox untrusted uploaded assets where appropriate.

## 10. Data protection

- Private MinIO buckets.
- Short-lived signed URLs.
- Access check before URL issuance.
- Encryption in transit.
- Secrets management.
- Data retention and deletion policy.
- **Audit logging — implemented (B6)**: an append-only `AuditEvent` table
  records the closed action set in `domain/audit-actions.ts` (organization
  lifecycle, membership and invitation changes, rights confirmation, export
  download issuance, project deletion). Rows carry no foreign keys on purpose:
  an audit entry must outlive the user, organization or project it describes.
  Writes are best-effort — an audit-store outage is logged at error level but
  never fails the audited operation. Reads are owner/admin only for
  organization trails (`GET /organizations/:id/audit`, `manageOrganization`),
  and an invitation's token is never written to or readable from an audit row.
- No sensitive payloads in application logs.
- Backups and restore tests.
