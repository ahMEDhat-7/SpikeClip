# SpikeClip — Full Project QA and Production-Readiness Test Plan

**Target under test:** `feat/tier-c-production-readiness`  
**Audit workspace:** `qa/tier-c-full-audit` (created from the exact target-branch HEAD)  
**Target HEAD at audit start:** `601f6b4b7f223402384c956d0f7b415a6fa9ca65`  
**Baseline comparison:** `main` — target branch was 22 commits ahead and 2 commits behind; 261 changed files, 16,890 additions and 812 deletions.  
**Plan status:** Defined; execution not yet started.  
**Rule:** A test is not PASS until its command/scenario, environment, result and evidence are recorded.

## 1. Goals and release gates

1. Discover reproducible defects, regressions, security weaknesses and operational gaps.
2. Map every product capability and critical code path to one or more tests.
3. Preserve existing behavior and user data; avoid broad rewrites.
4. Fix confirmed defects on this QA branch in small, independently verifiable changes.
5. Re-run the failing test and all relevant regression suites after each fix.
6. Produce a final release-readiness report with evidence and explicitly listed residual risks.

### Severity

- **P0 / Blocker:** data loss, tenant isolation/authentication bypass, secret exposure, unsafe destructive behavior, or core production outage.
- **P1 / Critical:** major user journey broken, billing/usage incorrect, render/export corruption, or a security issue with material impact.
- **P2 / Major:** important feature broken with a workaround, significant reliability/performance/accessibility defect.
- **P3 / Minor:** limited UI, documentation, or low-impact edge-case defect.
- **Info:** improvement or risk that is not yet a defect.

### Finding states

`New` → `Reproduced` → `Fix in progress` → `Fixed` → `Regression passed` → `Closed`.

Use `Needs environment`, `Not reproducible`, or `Accepted risk` when appropriate. Never call an untested assumption a bug.

## 2. Repository baseline and test environment

### Confirmed repository structure

- pnpm workspace + Turborepo.
- `apps/api`: NestJS, Prisma, PostgreSQL, Redis/BullMQ, storage, external providers and workers.
- `apps/web`: Next.js App Router and React.
- `packages/shared`: shared domain logic, discovery algorithms, edit-document, captions, export and usage contracts.
- Docker Compose services include the database, Redis, object storage and reverse-proxy infrastructure.
- Playwright browser E2E configuration exists at the repository root.

### Environment prerequisites

- Node.js 22 (CI configuration) and pnpm 9.0.0; root package requires Node >=20.
- Frozen lockfile install.
- Docker Engine / Compose.
- Disposable test PostgreSQL and Redis databases; never point destructive tests at production.
- MinIO test bucket with test-only credentials.
- FFmpeg and ffprobe.
- System Google Chrome for the current Playwright configuration.
- Test-only auth, Stripe, email, AI/transcription and storage configuration. Use provider mocks or sandbox accounts; never commit real secrets.
- A controlled set of licensed/owned media fixtures: short/long, portrait/landscape, no audio, multiple speakers, Arabic, English, code-switching, corrupt and unsupported inputs.

### Environment safety

- Use isolated database names and object-store prefixes.
- Take a database snapshot before migration/destructive tests.
- Do not use production user accounts, media, API keys, payment methods or storage buckets.
- Redact credentials, cookies, signed URLs, source URLs and personal data from logs and evidence.
- Verify cleanup after every destructive scenario.

## 3. Phase A — Static baseline and reproducibility

Run from a clean checkout of the target branch, after verifying the exact SHA:

1. `pnpm install --frozen-lockfile`
2. `pnpm --filter @spikeclip/shared build`
3. `pnpm --filter @spikeclip/api prisma:validate`
4. `pnpm lint`
5. `pnpm test`
6. `pnpm build`
7. `pnpm test:e2e` with disposable Postgres/Redis/MinIO and required migrations.
8. `pnpm test:ui` with API, web and Chrome available.
9. `pnpm exec depcruise apps/api/src apps/web/src packages/shared/src --config .dependency-cruiser.cjs --output-type err`
10. `docker compose config` and `docker compose -f docker-compose.dev.yml config`.
11. Run dependency, secret, license and static-security scans; record tool versions and complete machine-readable output.

For every command record exit code, duration, test count, skipped/pending tests, warnings and artifact locations. Do not silently retry until green: preserve the first failure.

## 4. Phase B — Build, configuration, deployment and migrations

- Verify all workspace packages build independently and through the root build.
- Verify production and development Dockerfiles build; inspect final image contents for secrets, dev dependencies, source maps and unnecessary tools.
- Validate Compose service health checks, dependency ordering, ports, volumes, restart policies, resource limits and network exposure.
- Verify every required environment variable is validated at startup and unsafe production defaults fail closed.
- Test a clean database migration from zero and an upgrade from the previous supported schema.
- Check migration ordering, constraints, indexes, foreign keys, nullability, defaults and rollback/restore procedure.
- Verify Prisma schema and generated client are synchronized.
- Verify startup/shutdown, worker registration and graceful termination.
- Verify backups and restore to a clean disposable environment.

## 5. Phase C — Identity, authorization and organizations

### Authentication
- Sign-up: valid, duplicate, malformed, weak password, unverified email policy and provider outage.
- Sign-in: correct/incorrect credentials, throttling, locked/disabled user behavior.
- Sign-out: session invalidation and cookie clearing.
- Session: absent, malformed, expired, revoked, stale, cookie-cache and concurrent sessions.
- Google OAuth: configured, missing credentials, callback mismatch, denied consent and provider outage.
- Password reset and email verification: token issuance, expiry, single use, resend throttling, email provider failure.
- Cookie attributes: HttpOnly, Secure in production, SameSite, path, domain and expiration.
- CSRF/origin checks and cross-origin requests.

### Authorization / tenancy
- Personal-project creator access versus another user.
- Organization owner/admin/editor/viewer capability matrix.
- Invite creation, expiry, invalid token, reuse, revocation, duplicate invite and acceptance.
- Member removal, role changes, creator demotion and organization deletion behavior.
- Cross-tenant IDOR attempts for projects, sources, scenes, clips, edits, render jobs, artifacts, exports and usage.
- API v1 and legacy endpoints must enforce equivalent ownership rules.
- Verify non-members cannot distinguish a hidden resource from a missing resource where the contract requires 404.
- Verify capability failures return the documented 403 behavior.
- Verify every sensitive mutation writes the expected audit event without leaking secrets.

## 6. Phase D — Project, source acquisition and media pipeline

- Project create/list/detail/update/delete and personal/org ownership.
- Invalid, unsupported, malformed and hostile URLs.
- Rights confirmation and persistence of the user's assertion.
- YouTube URL variants, playlist/channel URLs, private/deleted/age-restricted/region-blocked videos, unavailable captions and provider throttling.
- YouTube Data API and Analytics API errors are actionable and sanitized; no signed URL, token, local path or provider payload leaks.
- Upload size boundaries, MIME spoofing, truncated uploads, zero-byte files and interrupted transfers.
- Storage keys are generated server-side; traversal and arbitrary bucket/key access are rejected.
- Authorized original-media upload/acquisition, official API metadata/eligible analytics retrieval, ffprobe, proxy/audio/thumbnail generation and status transitions.
- Retry, duplicate queue delivery, worker restart, stale lock/lease and partial artifact cleanup.
- Idempotency: repeated requests must not create duplicate jobs, assets, usage events or billable actions.
- Validate queue payloads at runtime; malformed payloads must fail safely.

## 7. Phase E — Content understanding, discovery and captions

- Transcription provider contract, malformed response, timeout, quota, rate limit and retry behavior.
- Word-level timestamps, overlapping speech, no speech, noisy audio, silence and long media.
- Arabic, Egyptian Arabic, Modern Standard Arabic, English and Arabic-English code-switching.
- RTL direction, punctuation, mixed numbers, emoji, Latin names and line wrapping.
- Speaker diarization: one/multiple speakers, speaker changes and missing speaker IDs.
- ContentMap schema validation, persistence, versioning and reproducibility.
- Semantic, fallback, heatmap and merged candidate discovery.
- Empty heatmap, unavailable heatmap, low-signal and duplicate candidate cases.
- Candidate score determinism, evidence traceability, boundaries and minimum/maximum duration.
- AI/provider output treated as untrusted input; prompt injection in transcript/source content must not alter system behavior.
- Verify deterministic fallbacks when an AI provider is disabled or unavailable.

## 8. Phase F — Editing document and studio

- Parse, validate, canonicalize and serialize supported document versions.
- Golden vectors and compatibility fixtures for old persisted documents.
- Add/remove/move/trim/split clips; reorder tracks; transforms, captions, audio and text.
- Undo/redo, command replay, empty history and invalid command handling.
- Concurrent edits, stale revision, conflict detection and optimistic concurrency.
- Autosave, reload, navigation away, network loss and retry.
- Timeline precision, frame boundaries, negative/out-of-range values, overlapping media and zero-duration segments.
- Arabic caption rendering, font fallback, bundled fonts and subtitle export.
- UI loading, empty, populated, error, unavailable and recovery states.
- Keyboard navigation, screen-reader labels, focus management and touch targets.
- Verify editor edits do not unexpectedly rerun upstream analysis.

## 9. Phase G — Rendering, workers, QA and exports

### Rendering
- Immutable document snapshot and revision binding.
- Render request validation and profile selection.
- FFmpeg argument construction: no shell interpolation of user/LLM strings.
- Portrait/landscape, codecs, frame rates, resolution, bitrate, audio/no-audio, long duration and unusual Unicode filenames.
- Captions, fonts, overlays, crop/reframe, audio mix, fades and transitions.
- Worker concurrency and global render slots.
- Queue delay, duplicate jobs, retryable/non-retryable failures, cancellation, restart and stale leases.
- Disk-full, memory pressure, missing FFmpeg, corrupt source, storage outage and worker termination.
- QA gate: output probe, duration, dimensions, audio/video streams, black frames, silence and missing artifacts.
- Failed QA must prevent publication/export.

### Export packages
- Only QA-approved artifacts are packaged.
- Empty package, mixed eligible/ineligible renders, missing object, oversized package and archive failure.
- Manifest correctness, deterministic filenames, ZIP integrity and metadata.
- Duplicate package jobs and stale claims.
- Signed download: expiry, tampered signature, wrong project/export ID, replay, filename injection, expired URL and unauthorized issue/list/get.
- Stream interruption, storage failure, content-disposition and no-store/referrer headers.

## 10. Phase H — Billing, usage, retention and audit

### Stripe / billing
- Checkout and portal with sandbox customer and plan/interval matrix.
- Missing Stripe configuration and invalid price IDs fail clearly.
- Webhook signature validation, missing secret, duplicate event, out-of-order event and provider retry.
- Subscription active, updated, canceled, unpaid and deleted transitions.
- Ensure a stale event cannot downgrade a newer subscription state.
- Ensure webhook replay cannot duplicate entitlements or usage.
- Verify checkout idempotency behavior and repeat purchase after expired/abandoned sessions.
- User/customer mapping and plan/limit consistency.

### Usage and quotas
- Each billable operation records one attributable usage event.
- Concurrent requests cannot exceed quotas through race conditions.
- Failed/canceled/retried work is metered according to the product contract.
- Plan upgrades/downgrades and organization attribution.
- Usage reporting totals reconcile with source events.

### Retention / audit
- Source, proxy, render and export object deletion at configured deadlines.
- Boundary times, timezone, invalid config and zero/negative values.
- Batch limit, repeated runs, partial failure, missing object and worker restart.
- Audit event retention and preservation of required security/legal records.
- Verify no live database record points to purged objects unless contractually expected.
- Verify deletion cannot cross tenant boundaries and is itself auditable.

## 11. Phase I — API, frontend, accessibility and browser workflows

### API
- All controller routes: success, validation failure, unauthenticated, unauthorized, not found, conflict, throttled and provider failure.
- DTO whitelist/forbid behavior, body limits, upload limits, CORS, security headers and exception normalization.
- API v1 contract and backward compatibility.
- Health/readiness/liveness and dependency-down behavior.
- Pagination, sorting, filtering and large response behavior.

### Web routes and states
- Public marketing pages, pricing, login, invite, profile, projects, project detail, organizations, studio and editor.
- Real authenticated journeys: sign up → create project → add source → analyze → inspect candidates → create/edit clip → render → QA → export/download.
- Organization invite and role change journeys.
- Payment checkout/portal journeys in Stripe test mode.
- Loading, empty, success, error, retry and offline states.
- Browser console/network errors, hydration errors, broken images and accessibility tree.

### Responsive / accessibility
- Viewports: 320, 360, 375, 390, 430, 640, 768, 1024, 1280, 1440 and 1920 px.
- Portrait and landscape; short viewport; browser zoom 200%.
- No unintended horizontal overflow or clipped controls.
- Keyboard-only operation, focus order, visible focus, labels, semantics, contrast and reduced motion.
- WCAG 2.2 AA checks with automated tooling plus manual review.
- Test actual populated Studio/editor states, not only empty placeholders.
- Lighthouse production build for performance, accessibility, SEO and best practices; retain reports.

## 12. Phase J — Security, performance, reliability and operations

- Threat model and abuse cases for authentication, tenancy, media ingestion, signed URLs, AI prompts and billing.
- Secret scan, dependency/SCA audit, SAST, container scan and license review.
- SSRF, path traversal, ZIP slip, command injection, XSS, CSRF, open redirect, IDOR, mass assignment and unsafe deserialization.
- File type/content mismatch, decompression bombs, oversized uploads and malicious media.
- Rate limits, brute force, resource exhaustion and queue flooding.
- Load tests for API reads/writes, concurrent uploads, discovery, render queue and export.
- Measure p50/p95/p99 latency, throughput, queue wait, render duration, memory, CPU and storage.
- Chaos tests: database, Redis, MinIO, AI provider, email, Stripe and worker unavailable/restarting.
- Verify structured logs, correlation IDs, Sentry events, metrics, alert thresholds and actionable runbooks.
- Restore backups and verify RPO/RTO against explicitly agreed targets.

## 13. Execution order and exit criteria

1. Freeze baseline SHA and preserve all first-run failures.
2. Run static/build/unit tests.
3. Run API integration/E2E against disposable services.
4. Run browser E2E and visual/accessibility checks.
5. Run security and tenancy tests.
6. Run media/render/export tests with controlled fixtures.
7. Run billing/usage/retention tests in isolated sandboxes.
8. Run performance, resilience and recovery tests.
9. Fix findings by severity; one logical fix per commit where practical.
10. Re-run focused tests, then all affected suites, then full CI-equivalent checks.
11. Review the final diff and migration/rollback impact.
12. Publish evidence-backed release-readiness report.

Release gate:
- No open P0 or P1 defects.
- No known cross-tenant access or secret exposure.
- All required migrations and restore checks pass.
- All critical end-to-end journeys pass.
- Required test suites pass with no unexplained skips.
- Security scan findings are resolved or explicitly accepted by the owner.
- Performance/availability targets are agreed and measured.
- All remaining P2/P3 issues have owners and documented workarounds or acceptance.
