# Security, Better Auth & Authorization

## 1. Authentication decision

Better Auth is the selected authentication framework. The current README documents Google OAuth and cookie-based JWT sessions; migration must be planned from the actual implementation and existing user records.

Do not treat authentication as equivalent to authorization.

- Authentication: who is the user?
- Authorization: what can this user do?
- Tenant isolation: which organization's resources can the user access?
- Resource ownership: who owns a project, source, clip or export?

## 2. Proposed authentication capabilities

P0:
- Email/password registration and sign-in.
- Email verification.
- Password reset.
- Session creation, refresh/expiry and sign-out.
- Session listing/revocation.
- Google OAuth if credentials and callback domains are available; otherwise P1.

P1:
- Organization/team support.
- Invitations.
- Role-based access.
- Passkeys and/or MFA based on security/product priorities.
- Admin session management.

P2:
- Enterprise SSO/SAML if needed.

Do not implement every Better Auth plugin by default. Select only capabilities with explicit product requirements and supported delivery infrastructure.

## 3. Integration architecture

Recommended initial design:
- Put Better Auth configuration in a shared workspace package (for example `packages/auth`) so Next.js and NestJS use one configuration and one schema.
- Mount Better Auth's official Next.js handler at `/api/auth/[...all]`, or choose a single backend host after an architecture spike.
- NestJS authenticates incoming API requests by calling the shared Better Auth server API with the request headers/cookies.
- Application domain data remains accessed through NestJS services. Better Auth owns its auth tables.
- Keep the public app/API origin same-site where possible and proxy routes deliberately.

The Better Auth NestJS integration package is community-maintained. Prefer the official Better Auth server API from a NestJS guard over introducing a community adapter unless a tested spike demonstrates clear value.

### Next.js route example (illustrative; verify against installed Better Auth version)

```ts
import { auth } from "@spikeclip/auth";
import { toNextJsHandler } from "better-auth/next-js";

export const { GET, POST } = toNextJsHandler(auth);
```

### NestJS guard concept (illustrative)

```ts
const session = await auth.api.getSession({
  headers: request.headers,
});

if (!session) {
  throw new UnauthorizedException();
}
```

Do not copy snippets blindly. Confirm the installed package version, header types, cookie behavior, deployment origin, and adapter schema.

## 4. Database adapter

Use the supported Better Auth database adapter compatible with the repository's Prisma/PostgreSQL versions. The public Better Auth Prisma docs may specify a particular Prisma major version; verify current compatibility before installing or migrating. Do not upgrade Prisma major versions solely to match an example without checking repository compatibility.

Generate/apply Better Auth schema migrations using the supported CLI/adapter workflow. Review generated migrations before applying to production.

## 5. Session and cookie requirements

- Secure cookies in production.
- HttpOnly cookies.
- Appropriate SameSite policy.
- Correct domain/path.
- HTTPS-only production.
- Explicit trusted origins.
- CSRF protections according to Better Auth integration.
- No token storage in localStorage.
- Rotate/revoke sessions after sensitive account events.
- Short and documented session expiry policy.
- Avoid logging cookies, tokens or OAuth secrets.

## 6. Authorization model

Proposed organization roles:
- `owner`
- `admin`
- `editor`
- `viewer`

Suggested permission matrix:
| Capability | Owner | Admin | Editor | Viewer |
|---|---:|---:|---:|---:|
| View projects | Yes | Yes | Yes | Yes |
| Create projects | Yes | Yes | Yes | No |
| Edit project settings | Yes | Yes | Yes | No |
| Edit clips/EDL | Yes | Yes | Yes | No |
| Export/download | Yes | Yes | Yes | Configurable |
| Manage brand kits | Yes | Yes | Configurable | No |
| Invite members | Yes | Yes | No | No |
| Change roles | Yes | Configurable | No | No |
| Delete organization | Yes | No | No | No |

This is a proposed matrix. Implement server-side permissions and resource-scoped queries. Do not trust role claims supplied by the browser.

## 7. Existing account migration

Before migration:
1. Inspect current auth provider, user table, session table, provider account links and cookie strategy.
2. Map old user IDs to Better Auth user IDs or preserve IDs where safe.
3. Map Google provider accounts without losing account ownership.
4. Decide whether users must reauthenticate.
5. Invalidate old sessions safely.
6. Add rollback plan.
7. Test duplicate email and account linking behavior.
8. Test password migration feasibility; never assume password hashes are compatible.
9. Communicate reauthentication if required.

Never copy passwords or plaintext credentials. If password hash compatibility is uncertain, use a secure reset flow.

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
- Audit logging.
- No sensitive payloads in application logs.
- Backups and restore tests.
