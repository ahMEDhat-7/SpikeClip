# SpikeClip — Full Production Implementation Plan

**Document type:** Product + Engineering execution specification  
**Repository:** \`ahMEDhat-7/SpikeClip\`  
**Baseline branch:** \`main\`  
**Baseline commit audited:** \`c086f3e3fd9e1ced69b9528d08ebaef402be1fec\`  
**Audit date:** 2026-12-28  
**Status:** Proposed execution baseline — not a production sign-off  
**Scope:** Frontend, backend, shared domain, data, media pipeline, infrastructure, security, quality, operations, and launch

---

## 1. Mission and product outcome

Ship SpikeClip as a reliable creator workflow that takes a user from source discovery to a finished, validated, downloadable short-form video:

1. Discover a source using a YouTube URL or a connected creator account.
2. Retrieve only supported metadata and, where eligible, creator-authorized analytics.
3. Obtain an authorized original media file or approved media source.
4. Validate rights, ownership, media integrity, and processing eligibility.
5. Analyze the media and generate evidence-backed candidate moments.
6. Let the user review and refine candidates in the Studio.
7. Persist edits as a versioned editing document.
8. Render and quality-check clips asynchronously.
9. Package and deliver secure exports.
10. Preserve a trustworthy project history, usage record, and recovery path.

The product must be honest about what it can and cannot infer. It must never claim that a YouTube watch URL supplied media bytes, that unavailable retention data exists, that a render completed before its artifact was validated, or that an operation succeeded when its durable state says otherwise.

### 1.1 Production definition

SpikeClip is production-ready only when:

- The core user journeys work end-to-end in a production-like environment.
- Every advertised feature has a real implementation and truthful UI state.
- Resource ownership and tenant isolation are enforced by the backend and workers.
- Media ingestion, pipeline execution, editing, rendering, and export are recoverable after failures.
- Billing and usage accounting are idempotent and enforceable.
- Data is backed up and a restore has been demonstrated.
- Security and dependency risks are triaged and release blockers resolved.
- CI gates pass on the exact release commit and deployment/rollback are verified.
- Operators can observe, diagnose, and recover the system.
- External integrations have been tested with real staging accounts and approved media.

A successful build, mocked test, or green CI run alone is not production evidence.

---

## 2. Repository baseline and architectural context

### 2.1 Verified repository shape

The audited repository is a TypeScript monorepo with these primary workspaces:

| Area | Current implementation |
|---|---|
| Web | \`apps/web\`: Next.js 16, React 19, TypeScript, Tailwind CSS |
| API | \`apps/api\`: NestJS 11, TypeScript |
| Shared | \`packages/shared\`: shared schemas, domain types, algorithms, editing document, export utilities |
| Persistence | PostgreSQL 18 and Prisma |
| Jobs | Redis 8 and BullMQ |
| Media | FFmpeg/FFprobe and private MinIO-compatible storage |
| Deployment | Docker, Docker Compose, nginx, systemd and VPS scripts |
| CI/CD | GitHub Actions workflows in \`.github/workflows/ci.yml\` and \`.github/workflows/cd.yml\` |
| Quality | Jest, Playwright, TypeScript checks, dependency-cruiser, Prisma validation |

The API has presentation, application, domain, and infrastructure areas. The web app has app routes, application hooks/providers, domain entities/ports, infrastructure API clients, and presentation components. The shared package contains the editing document model, discovery algorithms, pipeline utilities, organization roles, usage and export logic.

### 2.2 Existing product capabilities visible in the codebase

The repository already contains substantial foundations:

- Better Auth integration, Google OAuth configuration, organization and role models.
- Project, source, scene, clip, export, audit, and usage persistence.
- Project access services and organization membership/role handling.
- YouTube Data API and Analytics-facing provider code, quota guard, and tests.
- Rights-confirmation fields and guarded media acquisition paths.
- Source preparation, transcription, semantic candidate discovery, and pipeline orchestration.
- BullMQ workers split into network, compute, render, and package workload classes.
- FFmpeg rendering, render leases/slots, QA checks, cancellation/retry tests, and export packaging.
- A versioned shared editing document with schemas, reducer, compiler, canonicalization, hashing, and tests.
- Web pages for public content, login, pricing, profile, organizations, projects, and project editor.
- API clients and hooks for auth, projects, analysis, pipeline runs, export, and YouTube.
- Unit/integration/E2E test suites and deployment/runbook documentation.

These are foundations to verify and improve, not a reason to rewrite the architecture.

### 2.3 Evidence limitations

This audit reads the repository and documentation at the baseline SHA. It does not establish that live Google OAuth, eligible YouTube Analytics reports, production credentials, VPS deployment, external AI providers, real media export, or production rollback have been exercised. Those remain external verification items until staging evidence is recorded.

Existing readiness documents contain historical statuses and notes. Their status must be reconciled with the audited main branch before being treated as current evidence.

### 2.4 Source-of-truth documentation

The implementation must reconcile and maintain these existing documents:

- \`docs/PRD.md\`
- \`docs/MASTER-ENGINEERING-ROADMAP.md\`
- \`docs/PRODUCTION-READINESS.md\`
- \`docs/BACKEND-READINESS-MATRIX.md\`
- \`docs/GO-LIVE-CHECKLIST.md\`
- \`docs/ENGINEERING-STANDARDS.md\`
- \`docs/ARCHITECTURE.md\`
- \`docs/PIPELINE-SPECIFICATION.md\`
- \`docs/RUNBOOK.md\`
- \`docs/SECURITY-AUTH.md\`
- \`docs/qa/BUG-REGISTER.md\`
- \`docs/qa/TEST-PLAN.md\`

This plan is the integrated execution view. It does not silently override legal, product, security, or operational sign-off requirements in those documents.

---

## 3. Product principles and non-negotiable constraints

1. **Truthful capabilities:** never fabricate heatmaps, retention, metadata, AI evidence, progress, usage, or completion.
2. **Authorized media only:** a public URL, public video, or connected channel is not by itself permission to download or process media.
3. **Official YouTube API boundary:** use YouTube Data API for supported metadata and YouTube Analytics API for eligible, creator-authorized analytics. Neither is a general-purpose video download API.
4. **No yt-dlp dependency:** do not add yt-dlp or bypass platform access controls, DRM, or restrictions.
5. **Durable workflow state:** PostgreSQL and durable object storage are authoritative. Redis/BullMQ coordinates execution; it is not the only record of work.
6. **Async processing:** media analysis and rendering must not run inside request/response handlers.
7. **Tenant isolation:** every resource access, including nested artifacts and worker operations, must be scoped to an authorized user or organization.
8. **Recoverability:** duplicate requests, duplicate jobs, worker crashes, timeouts, provider outages, and partial storage/database failures must not corrupt user state.
9. **Observable behavior:** user-facing status and operator telemetry must reflect persisted reality.
10. **One canonical edit model:** the versioned shared editing document is the source of truth for edits; legacy representations are compatibility adapters only.
11. **Cost and resource safety:** all expensive provider, upload, analysis, and render operations must be bounded and accounted for.
12. **Incremental change:** retain working, tested foundations. Refactor only where evidence demonstrates correctness, security, reliability, or maintainability benefits.

---

## 4. Product journeys and acceptance outcomes

### 4.1 Public discovery and conversion

**Journey:** landing page → feature explanation → pricing → sign-up/login → onboarding.

Requirements:
- Explain the product accurately: audience-led discovery where eligible, content-based discovery where not, authorized media required for processing.
- Distinguish supported features from planned or unavailable integrations.
- Keep plan, quota, billing, and feature claims aligned with backend enforcement.
- Provide responsive layouts, keyboard access, semantic structure, accessible contrast, and reduced-motion behavior.
- Use correct canonical metadata, sitemap, robots behavior, social previews, and localized metadata.
- Do not expose private project information or authenticated API data in public routes.

Acceptance:
- Public pages render correctly in supported viewport sizes and locales.
- All CTA destinations and auth callback paths work.
- Pricing claims match backend plan configuration and usage enforcement.
- No broken links, console errors, hydration errors, or inaccessible primary controls in the release browser matrix.

### 4.2 Account, authentication, and onboarding

**Journey:** sign-up → verification where enabled → sign-in → session → profile/onboarding → connect YouTube when useful.

Requirements:
- Verify email/password, session refresh, logout, expired session, revoked session, password reset, and email verification.
- Verify Google OAuth callback, state/CSRF, redirect allowlist, scopes, account linking, token refresh, revocation, reconnect, and disconnect.
- Keep account identity separate from YouTube channel identity.
- Support users with no connected channel and users who do not qualify for Analytics reports.
- Make organization selection and membership context explicit.
- Ensure user-facing errors are safe and actionable.

Acceptance:
- Real staging account can complete each supported auth path.
- No open redirect, cross-account linking, token leakage, or session confusion.
- A revoked Google credential produces a reconnect action, not a fabricated empty report.
- Verification/reset email delivery is proven with the configured production email provider before requiring email verification.

### 4.3 Source creation and authorized media

**Journey:** paste URL → metadata lookup → create source/project → rights confirmation → upload authorized original media → validate → source ready.

Requirements:
- Canonicalize supported YouTube URL variants and reject malformed or unsupported hosts.
- Retrieve metadata through the official API with quota accounting, caching, bounded retries, and clear provider errors.
- Keep metadata-only source state separate from media-ready state.
- Require explicit rights confirmation and record actor/time/source.
- Provide a secure upload flow with size limits, content inspection, checksum, duration/codec validation, upload completion idempotency, and resumability where required.
- Prevent processing until the media object exists, is verified, and is authorized.
- Provide clear instructions when a URL can be inspected but its media cannot be acquired through an approved path.

Acceptance:
- A metadata-only project cannot enter processing.
- An authorized original media upload can complete and pass inspection.
- Invalid, corrupt, unsupported, oversized, or unauthorized media is rejected with actionable errors.
- Upload retry, duplicate completion, interrupted transfer, and storage/database partial failure are recoverable.
- Source provenance and rights assertion remain queryable in audit records.

### 4.4 Analysis and moment discovery

**Journey:** start analysis → view stages/progress → review discovered moments and evidence → refine selection.

Requirements:
- Model each pipeline stage with explicit state, version, input/output artifacts, provenance, progress, retryability, and error classification.
- Run audio/visual work in parallel when dependencies permit.
- Persist transcripts, timestamps, candidate moments, scores, and evidence.
- Support Arabic, Egyptian Arabic, Modern Standard Arabic, English, and code-switching where provider capability permits.
- Keep original transcript separate from normalized or translated text.
- Show the discovery method for each candidate: authorized retention, semantic, duration fallback, audio, visual, or other configured strategy.
- Explain unavailable signals honestly; never label inferred engagement as measured retention.
- Provide stable deterministic ranking for identical inputs and algorithm versions.

Acceptance:
- User can see which stage is running, completed, blocked, or failed.
- Every candidate has source time ranges and evidence/provenance.
- Missing retention data does not block other valid discovery strategies.
- Re-running an unchanged input/configuration is idempotent.
- The UI never invents a percentage where the underlying stage has no measurable progress.

### 4.5 Studio editing

**Journey:** select a moment → open editor → preview → adjust framing/crop/captions/audio/timing → undo/redo → save revision.

Requirements:
- Use \`EditDocumentV1\` (or the current canonical version) as the authoritative editing state.
- Validate every command at the boundary and enforce document invariants.
- Persist immutable edit revisions with optimistic concurrency and content hashes.
- Provide predictable undo/redo, dirty state, autosave/recovery behavior, and conflict handling.
- Ensure timeline timebase, clip boundaries, captions, and audio remain synchronized.
- Provide usable keyboard controls and accessible labels.
- Preserve user changes across refresh, session expiry, and render retry.
- Keep preview behavior consistent with server-rendered output; disclose preview-only effects if not rendered.

Acceptance:
- A saved revision can be loaded and deterministically compiled into a render plan.
- Concurrent edits produce an explicit conflict instead of silent overwrite.
- Undo/redo restores the expected document and survives save/reload.
- Timeline, preview, captions, and final output agree within defined timing tolerance.

### 4.6 Rendering, QA, and export

**Journey:** request render → queue → render → QA → repair/review if needed → export package → download.

Requirements:
- Render jobs must be durable, idempotent, leased, bounded, cancellable, and restart-safe.
- Use safe FFmpeg argument arrays and validated filter graph inputs.
- Validate codecs, resolution, aspect ratio, frame rate, audio, caption shaping, output duration, and artifact integrity.
- Run automated QA before marking a render/export complete.
- Support explicit QA pass, repairable warning, manual review, and failure outcomes.
- Persist export artifacts and package manifests.
- Authorize each download and issue short-lived signed links.
- Support individual and batch/package exports as specified by the PRD.
- Keep expired links, missing artifacts, and deleted projects recoverable or clearly terminal.

Acceptance:
- Render completion is only recorded after output persistence and QA.
- Duplicate render requests do not create duplicate billable work or inconsistent artifacts.
- Cancelled jobs stop safely and release resources.
- A package can be downloaded, unpacked, and integrity-checked.
- Cross-tenant download attempts fail closed.
- Arabic RTL and English caption output is verified from real rendered files.

### 4.7 Billing, usage, and organizations

Requirements:
- Centralize plan entitlements and usage policy; frontend display is not an enforcement boundary.
- Define usage units, reservation, commit, release, reconciliation, and idempotency semantics.
- Make concurrent usage reservations safe.
- Verify Stripe checkout, webhook signature, duplicate delivery, subscription lifecycle, cancellation, payment failure, and plan changes if Stripe is enabled for launch.
- Enforce organization membership, role capabilities, invitations, and audit history on every operation.
- Clearly separate personal and organization-owned project access.
- Never charge twice after a retry or webhook replay.

Acceptance:
- Backend rejects operations beyond quota/budget even when requests bypass the UI.
- Duplicate webhook/job/request delivery does not double-charge.
- Usage ledger reconciles to completed work and documented provider costs.
- Organization viewers/editors/admins/owners have verified least-privilege behavior.

---

## 5. Frontend implementation plan

### 5.1 Architecture and boundaries

Primary paths:
- \`apps/web/src/app/\`
- \`apps/web/src/application/\`
- \`apps/web/src/domain/\`
- \`apps/web/src/infrastructure/api/\`
- \`apps/web/src/presentation/\`
- \`apps/web/src/components/ui/\`
- \`apps/web/src/i18n/\`

Tasks:
- **FE-001 — Route and page inventory (P1):** map every route, auth requirement, data dependency, error boundary, metadata rule, and navigation path. Identify stale, duplicate, unreachable, or incomplete pages.
- **FE-002 — Layering audit (P1):** keep route components composition-focused; application hooks own orchestration; domain types/ports stay framework-agnostic; API clients own transport details.
- **FE-003 — API contract alignment (P0):** compare every client method and DTO with the actual NestJS route, status code, schema, auth requirement, and error response. Remove stale endpoints and duplicated response types.
- **FE-004 — Shared state vocabulary (P0):** use one typed lifecycle vocabulary for source, pipeline run, stage, clip, render, export, and billing state. Map server states centrally; do not invent frontend-only success states.
- **FE-005 — Error model (P0):** centralize mapping of stable API error codes to safe messages, retry actions, reconnect actions, and telemetry context.
- **FE-006 — Request lifecycle (P1):** standardize abort handling, duplicate-submit protection, stale response handling, retries, and optimistic updates. Do not retry non-idempotent mutations without an idempotency key.
- **FE-007 — Component boundaries (P2):** keep UI primitives reusable and domain-specific presentation components cohesive. Avoid a generic component framework built solely for hypothetical future needs.

### 5.2 Design system and accessibility

- **FE-008 — Design token inventory (P1):** consolidate color, typography, spacing, radius, shadow, focus, motion, and breakpoints into documented tokens.
- **FE-009 — Primitive audit (P1):** review buttons, inputs, dialogs, sheets, tabs, progress, badges, cards, skeletons, toasts, and empty states for consistent variants and semantics.
- **FE-010 — Accessibility (P0):** keyboard navigation, visible focus, dialog focus trap/return, form labels, error association, accessible status announcements, contrast, reduced motion, and screen-reader names.
- **FE-011 — Responsive QA (P1):** verify mobile, tablet, laptop, and wide desktop for public pages, dashboard, project settings, moment board, editor, and export flows.
- **FE-012 — Motion/performance (P2):** respect reduced-motion preferences, avoid expensive continuous animation, and ensure animation does not delay interaction or cause layout shift.
- **FE-013 — Theme/locale consistency (P1):** test light/dark theme and locale changes across route transitions, persisted settings, auth callbacks, and browser refresh.

### 5.3 Page and workflow requirements

| Task | Scope | Priority | Required outcome |
|---|---|---:|---|
| FE-014 | Landing and feature pages | P1 | Accurate product claims, clear media requirements, working CTA and responsive layout |
| FE-015 | Pricing | P0 | Prices/entitlements match backend; unavailable billing states are explicit |
| FE-016 | Login/signup/session | P0 | Complete supported auth, verification, reset, expired-session and OAuth recovery |
| FE-017 | Onboarding | P1 | Explain project creation, channel connection, analytics eligibility and authorized media |
| FE-018 | YouTube connection/browser | P1 | Show channel identity, connection status, scopes, eligibility and reconnect/disconnect |
| FE-019 | Project list/detail | P0 | Correct ownership, pagination, empty/loading/error states, status and actions |
| FE-020 | URL source input | P0 | URL validation, metadata preview, duplicate handling, clear next step for media acquisition |
| FE-021 | Upload UX | P0 | Progress, validation, retry/resume, cancellation, rights status and recovery |
| FE-022 | Pipeline run panel | P0 | Durable stage state, real progress, retry/cancel, refresh recovery and event fallback |
| FE-023 | Moment board/heat strip | P0 | Evidence/provenance, source timestamps, score explanation and unavailable-signal states |
| FE-024 | Clip card/selection | P1 | Clear candidate distinctions, preview, duration, confidence and selection behavior |
| FE-025 | Studio/editor | P0 | Timeline, preview, crop, captions, audio, revision save, undo/redo and conflict handling |
| FE-026 | Render/QA view | P0 | Queue status, QA result, warnings, repair/retry/cancel and no premature success |
| FE-027 | Export packages | P0 | Package history, expiry, authorized download, retry and missing-artifact recovery |
| FE-028 | Usage/billing | P1 | Current plan, measured usage, limit explanations, checkout and billing lifecycle |
| FE-029 | Organization/workspace | P1 | Membership, roles, invitation lifecycle, audit feed and access-denied states |
| FE-030 | Profile/settings | P1 | Account details, locale, connected accounts, security and account lifecycle |
| FE-031 | Legal/support pages | P1 | Current terms/privacy/support content and working navigation |
| FE-032 | Global errors/not-found | P1 | Helpful recovery actions, safe diagnostics and consistent chrome |

### 5.4 Frontend data and realtime behavior

- Use typed API clients under \`apps/web/src/infrastructure/api/\`; no ad-hoc fetch logic in leaf components.
- Use application hooks for project, source, analysis, pipeline, auth, YouTube, edit, render, and export workflows.
- Treat API response data as untrusted until runtime-validated where it crosses a trust boundary.
- Use SSE where implemented and reliable; retain polling/re-fetch fallback for reconnect, tab suspension, proxy interruption, and missed events.
- On reconnect, fetch authoritative persisted state before resuming event display.
- Do not treat an event stream as the sole state source.
- Use request cancellation when navigating away or replacing a request.
- Avoid stale responses overwriting a newer project, source, or edit revision.
- Make every mutation's idempotency behavior explicit.
- Keep sensitive signed URLs out of persistent browser storage and logs.

### 5.5 Frontend testing

- Unit tests for formatting, validation, lifecycle mapping, reducers, URL handling, callback URLs, and state utilities.
- Component tests for loading, empty, success, error, disabled, keyboard, and accessibility behavior.
- API-client contract tests for request body, headers, status, schema, and error mapping.
- Integration tests for auth, upload, source creation, pipeline events, editor persistence, and exports.
- Playwright E2E for public conversion, auth, project creation, source metadata, authorized upload, pipeline, moment review, editor, render, QA, export, and org roles.
- Failure-path E2E for provider timeout, upload interruption, lost SSE connection, expired session, quota exceeded, render failure, expired download, and cross-tenant access.
- Visual regression only for stable high-value screens; do not let screenshot tests replace semantic assertions.

**Frontend exit gate:** all P0 journeys work in browser E2E against a real test API and controlled infrastructure; no critical accessibility, hydration, console, or API-contract defect remains.

---

## 6. Backend implementation plan

### 6.1 Architecture and module boundaries

Primary paths:
- \`apps/api/src/presentation/\`
- \`apps/api/src/application/\`
- \`apps/api/src/domain/\`
- \`apps/api/src/infrastructure/\`
- \`apps/api/prisma/\`
- \`packages/shared/src/\`

- **BE-001 — Module inventory (P1):** map all Nest modules, controllers, services, providers, repositories, workers, queue registrations, and runtime entrypoints.
- **BE-002 — Dependency direction (P0):** enforce Presentation → Application → Domain; Infrastructure implements inner-layer ports. Domain must not import Nest, Prisma, BullMQ, FFmpeg, provider SDKs, or storage implementations.
- **BE-003 — Use-case ownership (P1):** keep controllers transport-focused; move orchestration into cohesive application services/use cases; keep invariants in domain/shared logic.
- **BE-004 — Contract standardization (P0):** validate DTOs, query parameters, queue payloads, provider responses, persisted JSON, and edit documents at runtime.
- **BE-005 — Error envelope (P0):** standardize stable error code, safe message, retryability, correlation ID, and HTTP mapping.
- **BE-006 — API documentation (P1):** ensure OpenAPI describes actual endpoints, auth, DTOs, status codes, pagination, errors, and idempotency behavior.
- **BE-007 — Dead/legacy code audit (P2):** identify unused providers, duplicate services, deprecated models, dead routes, and obsolete config. Remove only after call-site and runtime-registration verification.
- **BE-008 — Transaction boundaries (P0):** document and test DB transaction scope for project creation, rights confirmation, upload completion, pipeline creation, edit revision, usage reservation, render finalization, and export completion.

### 6.2 Authentication, authorization, and tenancy

- **BE-009 — Better Auth lifecycle (P0):** verify signup, signin, signout, session expiry/refresh, verification, reset, OAuth callback, account linking, and revocation.
- **BE-010 — Token vault (P0):** confirm one authoritative Google token lifecycle; encryption, key rotation, refresh serialization, revoked token recovery, disconnect, and deletion.
- **BE-011 — OAuth hardening (P0):** state/CSRF, callback origin, redirect allowlist, scope minimization, channel identity, consent changes, and replay protection.
- **BE-012 — Resource authorization (P0):** audit every controller, service, repository, worker, artifact, download, and nested resource for owner/organization scope.
- **BE-013 — Organization roles (P1):** verify role capability matrix and invitation acceptance, expiry, revocation, and duplicate handling.
- **BE-014 — IDOR regression suite (P0):** for every resource family, test unauthenticated, personal cross-user, cross-org, removed-member, viewer-write, and stale-resource cases.
- **BE-015 — Audit events (P1):** record sensitive auth, org, source-rights, billing, export, and administrative actions without logging secrets or private media.

### 6.3 YouTube API and creator analytics

Relevant code includes:
- \`apps/api/src/infrastructure/youtube/youtube-direct-api.service.ts\`
- \`apps/api/src/infrastructure/youtube/youtube-quota-guard.service.ts\`
- \`apps/api/src/domain/ports/youtube-studio.provider.ts\`
- \`apps/api/src/presentation/youtube/\`
- \`apps/api/src/presentation/projects/\`

- **BE-016 — Data API contract (P0):** validate video/channel identifiers, metadata response schema, duration, thumbnails, statistics, visibility/availability, pagination, and provider error mapping.
- **BE-017 — Quota accounting (P0):** account for endpoint cost, retries, cache hits, pagination, and concurrent requests; protect against quota exhaustion and retry storms.
- **BE-018 — Analytics authorization (P0):** prove OAuth scopes, connected channel ownership, eligible video/report access, metric/dimension validity, date constraints, and report availability.
- **BE-019 — Retention provenance (P0):** store report source, channel/video identity, metric, dimensions, date range, retrieval time, granularity, and normalization version.
- **BE-020 — Unavailable vs zero (P0):** distinguish no report, no data, insufficient permission, unsupported metric, provider delay, and a genuine zero value.
- **BE-021 — Refresh and reconnect (P0):** serialize token refresh, handle invalid_grant/revocation, retry transient provider errors with bounded backoff, and request user action for consent changes.
- **BE-022 — Cache policy (P1):** define TTL per metadata/report type, invalidate appropriately, and avoid serving stale authorization-sensitive analytics.
- **BE-023 — API contract tests (P1):** use provider fixtures for valid, malformed, empty, quota-exceeded, forbidden, expired-token, and transient responses.
- **BE-024 — Live staging test (P0):** with an eligible creator account, prove actual metadata and permitted analytics behavior. Keep blocked until performed.

### 6.4 Media ingestion and storage

- **BE-025 — Source state machine (P0):** define transitions from metadata-only through rights-confirmed, upload-pending, uploaded, validated, ready, processing, failed, and deleted.
- **BE-026 — Upload integrity (P0):** verify byte size, file signature, MIME/container, codec, duration, stream count, dimensions, frame rate, corruption, and checksum.
- **BE-027 — Upload completion idempotency (P0):** duplicate completion and lost acknowledgement must resolve to the same durable source asset.
- **BE-028 — Storage abstraction (P1):** ensure local and MinIO implementations have equivalent privacy, atomicity, metadata, delete, and signed URL semantics.
- **BE-029 — Private objects (P0):** no public buckets; authorize before issuing short-lived links; never expose internal object keys as authorization.
- **BE-030 — Partial-failure reconciliation (P0):** handle object success/DB failure, DB success/lost response, incomplete multipart upload, deletion during processing, storage outage, and orphan cleanup.
- **BE-031 — SSRF and egress (P0):** do not fetch arbitrary user URLs; allowlist approved hosts and redirect targets; restrict worker egress for any permitted external acquisition.
- **BE-032 — Retention/deletion (P0):** define source, proxy, render, package, transcript, edit, audit, and backup lifecycle; verify legal hold and deletion semantics where applicable.

### 6.5 Pipeline orchestration and workers

- **BE-033 — Stage contract registry (P0):** document each stage's versioned input/output schema, artifacts, dependency, idempotency key, timeout, retry policy, concurrency class, cancellation, progress, and error class.
- **BE-034 — Durable dispatch (P0):** ensure committed DB state and queue intent cannot diverge; implement or verify transactional outbox/equivalent and reconciliation.
- **BE-035 — Idempotent workers (P0):** assume at-least-once delivery; duplicate jobs must not duplicate artifacts, charge, or advance state incorrectly.
- **BE-036 — Queue recovery (P0):** verify stalled jobs, lost acknowledgements, worker restart, Redis reconnect, retry exhaustion, dead-letter/manual recovery, and stale stage reconciliation.
- **BE-037 — Payload validation (P0):** validate all BullMQ payloads and referenced DB state before executing work.
- **BE-038 — Resource classes (P1):** preserve workload isolation for network, compute, render, and package classes; validate concurrency against CPU, memory, disk, provider quota, and storage bandwidth.
- **BE-039 — Cancellation (P0):** cancellation must stop future stage dispatch, signal active workers, release leases/reservations, and preserve completed immutable artifacts.
- **BE-040 — Temp cleanup (P0):** isolate attempt workspaces; cleanup in finally; record cleanup failure without masking primary failure; add periodic stale-temp cleanup.
- **BE-041 — Graceful shutdown (P0):** stop accepting work, drain or safely abandon active jobs, release/expire leases, close Redis/DB/storage clients, and exit within configured limits.
- **BE-042 — Reconciliation service (P0):** detect DB runs without jobs, jobs without valid runs, stale stage state, missing artifacts, incomplete finalization, and orphan storage.
- **BE-043 — Worker observability (P1):** log run/stage/job identifiers, attempt, duration, provider, resource class, retry, and terminal state with redaction.

### 6.6 AI, transcription, and content understanding

- **BE-044 — Provider contracts (P1):** define transcription, diarization, VAD, vision, semantic, embedding, and LLM ports with validated output schemas.
- **BE-045 — ASR reliability (P0):** validate word timestamps, language, confidence, speaker fields, duration alignment, and malformed/partial output; bound timeouts and cost.
- **BE-046 — Diarization and VAD (P1):** implement only if product acceptance requires it; define quality, provider, latency, cost, confidence, and fallback.
- **BE-047 — Visual understanding (P1):** implement scene, subject, OCR, visual action, and composition signals with source-time provenance; do not infer unsupported facts.
- **BE-048 — Semantic understanding (P1):** identify complete standalone ideas, explanations, Q&A, demonstrations, narrative arcs, humor, and useful context with structured evidence.
- **BE-049 — Prompt/model provenance (P1):** persist provider/model/prompt version, configuration, input artifact version, output schema version, and confidence.
- **BE-050 — Injection defenses (P0):** treat transcripts, metadata, OCR, captions, and media-derived text as untrusted input; prevent prompt instructions from overriding system policy or tool permissions.
- **BE-051 — Cost controls (P0):** estimate and reserve usage before expensive work; enforce timeout, token/audio limits, concurrency, retry caps, and monthly spend cap.
- **BE-052 — Fallback semantics (P0):** fallback strategies must be explicit and labeled; never describe duration/semantic heuristics as audience retention.

### 6.7 Discovery, scoring, and clip quality

- **BE-053 — Algorithm versioning (P1):** version candidate strategy, weights, thresholds, boundary logic, and model/prompt inputs.
- **BE-054 — Evidence model (P0):** each score component and explanation must reference source time ranges and evidence type.
- **BE-055 — Deterministic ranking (P1):** stable tie-breaking and repeatable results for identical input/configuration.
- **BE-056 — Consolidation (P1):** test overlapping, nested, adjacent, repeated, and semantically same candidates without losing distinct moments.
- **BE-057 — Boundary optimization (P1):** ensure context completeness, sentence boundaries, safe padding, duration constraints, and no unintended cut-offs.
- **BE-058 — Quality benchmark (P1):** build a rights-cleared, representative, human-labelled corpus covering Arabic, Egyptian Arabic, English, mixed language, long-form types, and varied audio/visual quality.
- **BE-059 — Evaluation (P1):** measure precision/recall or agreed ranking metrics, human preference, context completeness, false positives, and language-specific quality before changing weights.
- **BE-060 — Honest confidence (P0):** distinguish measured signals, model inference, and heuristic estimates in both API and UI.

### 6.8 Editing, rendering, QA, and export

- **BE-061 — Canonical EDL (P0):** keep shared versioned edit document authoritative; define migration/adapter behavior for legacy Clip, Job.studioEdits, and current generated-clip records.
- **BE-062 — Revision concurrency (P0):** enforce optimistic concurrency, immutable revision history, hash validation, and conflict recovery.
- **BE-063 — Render plan compiler (P0):** validate edit document, source timebase, crop, captions, audio, profile, fonts, and output settings before queueing.
- **BE-064 — Safe FFmpeg (P0):** use argument arrays and typed filter graph builders; never interpolate untrusted filenames, model output, captions, or user text into shell commands.
- **BE-065 — Renderer fingerprint (P1):** persist image digest, FFmpeg version, font manifest, codec configuration, and renderer settings for reproducibility.
- **BE-066 — Render lifecycle (P0):** verify lease ownership, timeout, heartbeat, cancellation, retry, restart, slot release, and cross-replica concurrency.
- **BE-067 — Output QA (P0):** validate duration, dimensions, frame rate, codec, audio/video stream, black frames, silence, A/V sync, caption presence/timing, and corruption.
- **BE-068 — Arabic and multilingual captions (P0):** verify font availability, shaping, bidi/RTL, punctuation, mixed-script order, line wrapping, and word timing from rendered output.
- **BE-069 — QA disposition (P0):** define pass, warning, auto-repair, manual-review, and hard-fail thresholds; persist evidence and version.
- **BE-070 — Export package (P0):** validate manifest, archive integrity, path safety, content types, filenames, package size, and checksum.
- **BE-071 — Download security (P0):** authorize every download, use short-lived signatures, prevent path traversal, and avoid leaking object keys or long-lived URLs.
- **BE-072 — Retention and cleanup (P0):** reconcile DB rows and object lifecycle, retry safe deletes, and never delete an object while reference state is uncertain.

### 6.9 Billing, usage, and payments

- **BE-073 — Entitlement registry (P0):** centralize plans, quotas, feature flags, and usage units in backend policy.
- **BE-074 — Reservation lifecycle (P0):** implement reserve → execute → commit/release/reconcile with unique operation identity and safe concurrent updates.
- **BE-075 — Cost ledger (P0):** record provider and render cost estimates/actuals with source, currency, timestamps, and reconciliation.
- **BE-076 — Stripe webhook safety (P1):** verify signatures, idempotency, replay handling, event ordering, retries, and subscription state reconciliation.
- **BE-077 — Budget fail-closed behavior (P0):** validate cap config and ledger availability; ensure invalid/unreadable state denies new spend rather than bypassing the cap.
- **BE-078 — Usage UI contract (P1):** expose measured usage and explain denied actions without disclosing internal cost details.

---

## 7. Shared package and contract plan

Primary path: \`packages/shared/src/\`.

- **SH-001 — Contract ownership (P0):** identify schemas/types that are truly shared by web/API/workers; keep server-only secrets and persistence types out.
- **SH-002 — Runtime schemas (P0):** use Zod schemas for external and persisted JSON contracts; infer TypeScript types from schemas where practical.
- **SH-003 — API contract generation (P1):** establish a single reviewed contract source or generated client/types where it reduces drift; do not duplicate hand-maintained DTOs.
- **SH-004 — Lifecycle enums (P0):** centralize stable state vocabularies and explicit transition validation.
- **SH-005 — Edit document (P0):** preserve schema versioning, canonicalization, hashing, reducer invariants, compiler and compatibility adapters.
- **SH-006 — Discovery algorithm (P1):** keep deterministic pure functions in shared package; isolate provider I/O and persistence in API.
- **SH-007 — Export schema (P1):** share manifest/metadata validation without leaking server-only signed URLs or storage credentials.
- **SH-008 — Package compatibility (P1):** define build outputs, type entrypoints, package exports, and workspace dependency rules consistently.
- **SH-009 — Golden fixtures (P1):** maintain stable contract and algorithm vectors for web/API/worker compatibility.
- **SH-010 — Dependency direction (P0):** no shared-package imports from app internals; no circular dependencies across packages.

---

## 8. Database and data lifecycle plan

Primary paths:
- \`apps/api/prisma/schema.prisma\`
- \`apps/api/prisma/migrations/\`
- \`apps/api/src/infrastructure/database/\`

- **DB-001 — Schema audit (P0):** verify every relation, FK, unique constraint, nullable field, enum, index, cascade, and ownership/tenant key against actual query patterns.
- **DB-002 — Tenant constraints (P0):** enforce ownership and organization scoping in queries and where possible in relational constraints.
- **DB-003 — Query performance (P1):** inspect high-volume project, pipeline, stage, scene, artifact, usage, export, and audit queries; add measured indexes and pagination.
- **DB-004 — Transaction safety (P0):** test concurrency and rollback for project creation, run dispatch, revision writes, usage reservations, render completion, and export finalization.
- **DB-005 — Migration safety (P0):** use expand-and-contract migrations; test upgrade from the current production schema, application compatibility, rollback/forward repair, and data preservation.
- **DB-006 — Connection management (P1):** set pool size/timeouts based on API and worker replica count; avoid connection exhaustion.
- **DB-007 — Backup and restore (P0):** automate encrypted backups, retention, restore validation, and documented RPO/RTO.
- **DB-008 — Deletion semantics (P0):** document soft-delete, hard-delete, legal hold, cascading records, retention snapshots, and object purge.
- **DB-009 — Data minimization (P1):** define retention for transcripts, source metadata, user data, OAuth credentials, usage, logs, audit events, and backups.
- **DB-010 — Operational migrations (P0):** migrations must run once per release under controlled deployment, not concurrently from every API replica.

---

## 9. Infrastructure, deployment, and operations plan

### 9.1 Runtime topology

Preserve the current modular monolith initially, with independently scalable worker classes where needed. Do not split services until measured load, ownership, or isolation requirements justify it.

Expected services:
- Next.js web
- NestJS API
- network/compute worker pool
- dedicated render worker pool
- package/retention worker pool
- PostgreSQL
- Redis configured for BullMQ durability (including \`noeviction\`)
- private MinIO-compatible object storage
- nginx/TLS edge
- monitoring and alerting stack

### 9.2 Tasks

- **OPS-001 — Environment contract (P0):** document every required variable, type, default, secret classification, validation, owner, and rotation path. Fail startup for invalid production config.
- **OPS-002 — Secrets (P0):** use strong unique secrets, least privilege, no secrets in git/images/logs, rotation procedures, and access review.
- **OPS-003 — Container hardening (P1):** non-root where feasible, pinned base images, minimal packages, health checks, read-only filesystem where practical, resource limits, and SBOM/provenance.
- **OPS-004 — Service isolation (P1):** separate render workers from network/compute workers; constrain FFmpeg CPU/memory/disk/processes and egress.
- **OPS-005 — Storage durability (P0):** private buckets, lifecycle policies, capacity alerts, integrity checks, backups/replication as required, and tested restore.
- **OPS-006 — Redis durability (P0):** noeviction, authentication, network isolation, persistence policy, memory alerts, and recovery test.
- **OPS-007 — PostgreSQL operations (P0):** backups, restore, vacuum/analyze, disk/connection monitoring, upgrade plan, and least-privilege accounts.
- **OPS-008 — Health endpoints (P0):** distinguish liveness from readiness; readiness checks critical dependencies without making optional integrations take down the service.
- **OPS-009 — Observability (P0):** structured logs, metrics, traces, correlation IDs, dashboards, alert routes, redaction, and retention.
- **OPS-010 — Capacity planning (P1):** benchmark upload throughput, concurrent analysis, render throughput, storage growth, queue wait, and provider rate limits.
- **OPS-011 — Deployment (P0):** build immutable artifacts once, record image digests, migrate safely, deploy, health-check, and verify the same artifact is running.
- **OPS-012 — Rollback (P0):** prove rollback with a controlled failure; define schema compatibility and data repair when rolling application versions backward.
- **OPS-013 — Incident runbooks (P1):** document DB outage, Redis outage, MinIO outage, provider outage, queue backlog, render saturation, token revocation, billing webhook failure, and suspected data exposure.
- **OPS-014 — Retention operations (P0):** monitor purge backlog and failures; make deletion idempotent and auditable.
- **OPS-015 — Cost monitoring (P1):** alert on provider spend, storage, egress, render capacity, and unexpected usage.

### 9.3 Service-level objectives

Set initial targets after measuring the staging baseline; do not invent targets without data. Define and publish:
- API availability and latency by endpoint class.
- Project creation and upload completion success.
- Pipeline start-to-first-progress and end-to-end completion distributions.
- Queue wait and worker success/retry rates.
- Render duration by source duration/profile.
- Export success and download availability.
- Provider error/quota rate.
- Recovery time and data-loss objectives.

For each SLO, define measurement window, exclusions, alert threshold, owner, and remediation playbook.

---

## 10. Security and privacy programme

- **SEC-001 — Threat model (P0):** map actors, trust boundaries, data flows, assets, abuse cases, and mitigations for browser, API, workers, providers, DB, Redis, storage, and deployment.
- **SEC-002 — Authentication review (P0):** session cookies, CSRF, CORS, OAuth state, redirect validation, account linking, token vault, and revocation.
- **SEC-003 — Authorization review (P0):** IDOR, BOLA, tenant boundaries, nested resources, worker payloads, export URLs, and organization roles.
- **SEC-004 — SSRF review (P0):** source URL parsing, redirects, DNS rebinding, private IPs, metadata endpoints, provider callbacks, and egress.
- **SEC-005 — Upload/media safety (P0):** content validation, parser isolation, decompression/resource exhaustion, malformed media, filename/path handling, and sandbox limits.
- **SEC-006 — Command injection (P0):** verify all process invocation uses safe argument arrays and typed options; test malicious filenames, captions, metadata, and model output.
- **SEC-007 — Web security (P0):** XSS, CSRF, CSP, cookies, headers, open redirects, dependency exposure, and sensitive caching.
- **SEC-008 — Secret protection (P0):** encryption at rest, key rotation, least privilege, redaction, incident rotation, and deletion.
- **SEC-009 — AI/media prompt injection (P1):** treat transcript, OCR, metadata, and media text as untrusted; prevent data exfiltration and unsafe tool invocation.
- **SEC-010 — Rate limits and abuse (P0):** login, OAuth, upload, project creation, analysis, render, export, invitation, and webhook controls.
- **SEC-011 — Dependency/container security (P0):** triage every high/critical advisory; patch with compatibility verification; exceptions require owner, rationale, compensating control, and expiry.
- **SEC-012 — Privacy lifecycle (P0):** document data categories, purposes, access, retention, deletion, export, subprocessors, and backups.
- **SEC-013 — Policy/legal review (P0):** obtain explicit legal/policy sign-off for the chosen YouTube/media acquisition model before enabling any acquisition path that requires it.
- **SEC-014 — Security regression tests (P0):** maintain automated cross-tenant, SSRF, upload, signed-link, OAuth, webhook, and injection tests.

---

## 11. CI/CD and engineering quality plan

Primary paths:
- \`.github/workflows/ci.yml\`
- \`.github/workflows/cd.yml\`
- \`.dependency-cruiser.cjs\`
- root/workspace package manifests
- Dockerfiles and deploy scripts

### 11.1 CI pipeline

- **CI-001 — Workflow inventory (P1):** map triggers, reusable workflows, permissions, concurrency groups, caches, artifacts, and job dependencies.
- **CI-002 — No duplicate stages (P0):** ensure one authoritative quality workflow; CD must consume the same tested commit/artifact rather than rerunning redundant full suites.
- **CI-003 — Frozen dependency install (P0):** use lockfile-enforced install and deterministic Node/pnpm versions.
- **CI-004 — Static checks (P0):** formatting, lint, strict type-check, package build, and architecture rules.
- **CI-005 — Tests (P0):** run shared, API, and web suites explicitly; run API/browser E2E with controlled services.
- **CI-006 — Database checks (P0):** Prisma validation, client generation, migration consistency, and migration integration test.
- **CI-007 — Security checks (P0):** dependency audit, CodeQL, secret scanning, container scan, and license policy as appropriate. No unconditional \`|| true\` on blocking checks.
- **CI-008 — Architecture gate (P1):** fail on newly introduced dependency violations; maintain a reviewed baseline while removing legacy cycles. Promote to fully blocking after baseline is clean.
- **CI-009 — Build once (P0):** build immutable web/API/worker images once, publish by digest, and promote the exact digest.
- **CI-010 — Smoke and connectivity (P0):** test image startup, service connectivity, health, migration, and basic authenticated API behavior.
- **CI-011 — Workflow permissions (P0):** least-privilege token permissions; pin third-party actions to reviewed immutable versions/SHAs where policy requires.
- **CI-012 — Concurrency/cancellation (P1):** cancel superseded branch runs safely; never cancel a deployment after irreversible migration without recovery handling.
- **CI-013 — Failure diagnostics (P1):** upload test reports, screenshots, traces, coverage, and logs with safe retention.
- **CI-014 — Branch protection (P0):** require the appropriate status checks and review policy on main; prevent unverified direct changes.
- **CI-015 — Release evidence (P0):** record exact SHA, workflow run, image digests, migration, deployment health, and rollback evidence.

### 11.2 Workflow design target

1. Install dependencies once per job using the frozen lockfile.
2. Run parallel static/type, unit, database/architecture, and security checks.
3. Run API/browser E2E where dependencies are available.
4. Build deployable artifacts only after required quality gates pass.
5. Publish immutable artifacts and capture digests.
6. Deploy the exact artifact after environment approval.
7. Run migration under a single controlled migration step.
8. Health-check and smoke-test.
9. Roll back automatically on a failed deployment health gate where safe.
10. Report deployment and rollback outcome.

Do not run duplicate test/build jobs in both CI and CD unless the second check validates a distinct deploy-time property.

---

## 12. Testing strategy and quality gates

### 12.1 Test pyramid

| Level | Purpose | Examples |
|---|---|---|
| Unit | Deterministic business rules | URL parsing, scoring, roles, state transitions, edit reducer, cost calculations |
| Contract | Runtime boundary correctness | DTOs, provider schemas, queue payloads, API clients, manifests |
| Integration | Real adapter behavior | Prisma, Redis/BullMQ, MinIO, FFmpeg, auth/session |
| Component | UI behavior | forms, dialogs, cards, timeline, status and recovery states |
| E2E | Complete journeys | auth → source → upload → pipeline → edit → render → export |
| Fault injection | Resilience | worker crash, timeout, duplicate job, lost ack, storage/Redis outage |
| Staging/live | External reality | OAuth, YouTube Analytics, email, Stripe, VPS deployment, rollback |

### 12.2 Mandatory regression scenarios

- Duplicate project creation and pipeline start.
- Duplicate queue delivery and worker restart at every durable stage boundary.
- DB commit succeeds but queue publish fails.
- Queue publish succeeds but API response is lost.
- Storage write succeeds but DB transaction fails.
- DB references an artifact that is missing or corrupt.
- User cancels while a worker is preparing, rendering, or packaging.
- Project is deleted while jobs or downloads are active.
- OAuth token expires, refresh races, is revoked, or loses scopes.
- YouTube API quota is exhausted or returns malformed/empty reports.
- Transcription provider times out, returns partial output, or malformed timestamps.
- LLM returns invalid schema or prompt-injection content.
- Render process crashes, exceeds timeout, loses lease, or restarts.
- Export link expires, artifact is missing, or caller belongs to another tenant.
- Duplicate Stripe webhook and out-of-order subscription event.
- Usage reservation races and release/commit is retried.
- Arabic/English/mixed captions render and remain synchronized.
- Redis, PostgreSQL, and MinIO recovery and backup restore.

### 12.3 Release gate

No P0 item may remain unresolved. P1 items may be deferred only with documented product/engineering owner approval, risk, mitigation, and target date. External items that cannot yet be exercised must remain explicitly BLOCKED and prevent the relevant capability from being advertised as production-verified.

---

## 13. Prioritized implementation roadmap

This roadmap is dependency-aware. Work can run in parallel only when contracts and prerequisites are stable.

### Phase 0 — Baseline and evidence reconciliation

**Priority:** P0  
**Scope:**
- Reconfirm main SHA, open PRs, branches, CI status, and deployment status.
- Reconcile existing roadmap, readiness matrix, bug register, go-live checklist, and QA test plan.
- Inventory all routes, controllers, modules, workers, schemas, and environment variables.
- Identify contradictions between docs and implementation.
- Create a traceable requirement-to-code-to-test matrix.

**Exit criteria:**
- No stale status is represented as current proof.
- Every P0/P1 finding has owner, affected path, acceptance criteria, and evidence.
- All external blockers are explicitly identified.

### Phase 1 — Security, correctness, and API contracts

**Priority:** P0  
**Scope:**
- Auth/token lifecycle, tenant authorization, IDOR, upload, SSRF, signed download, and command-execution review.
- Shared lifecycle/error/API contracts.
- Runtime validation for provider, queue, persisted JSON, and edit document boundaries.
- Transaction and idempotency audit.
- Dependency vulnerability triage.

**Exit criteria:**
- Critical authorization and injection tests pass.
- Stable API errors and state transitions are documented.
- No unresolved critical/high dependency issue without approved exception.
- All expensive mutations have explicit idempotency behavior.

### Phase 2 — Source, YouTube, and authorized ingestion

**Priority:** P0  
**Scope:**
- Official Data API metadata correctness and quota behavior.
- Creator Analytics eligibility and provenance.
- OAuth refresh/revocation/reconnect.
- Rights confirmation and media source state machine.
- Upload integrity and storage/database recovery.
- User-facing metadata-only versus media-ready states.

**Exit criteria:**
- Eligible staging account and rights-cleared media pass the real flow.
- Metadata-only sources cannot start processing.
- No unauthorized acquisition path exists.
- Upload retry and partial failures are proven recoverable.

### Phase 3 — Durable pipeline and worker reliability

**Priority:** P0  
**Scope:**
- Stage contracts, durable dispatch/outbox, idempotency, reconciliation, cancellation, retry, graceful shutdown, and cleanup.
- Queue isolation/resource class tuning.
- Real progress event and polling recovery.
- Worker failure injection.

**Exit criteria:**
- Each stage can safely retry after crash.
- DB and queue state converge after partial failure.
- No stuck pipeline or untracked artifact remains after reconciliation.
- User-visible progress reflects persisted state.

### Phase 4 — Discovery and content quality

**Priority:** P1  
**Scope:**
- ASR validation and provenance.
- Visual/audio/semantic capabilities according to PRD priorities.
- Algorithm versioning, candidate evidence, deterministic ranking, boundaries, and consolidation.
- Human-labelled evaluation corpus and quality metrics.
- Arabic/Egyptian Arabic/English/mixed-language coverage.

**Exit criteria:**
- Discovery claims are supported by evidence and correctly labelled.
- Quality is measured against a representative corpus.
- Changes to scoring are benchmarked and versioned.
- Missing providers/signals have explicit fallback behavior.

### Phase 5 — Studio and editing integrity

**Priority:** P0  
**Scope:**
- Canonical edit document integration across web/API/render.
- Revision concurrency and conflict UX.
- Timeline/preview timebase, crop, caption, audio, undo/redo, autosave and recovery.
- Legacy compatibility adapters and deprecation plan.

**Exit criteria:**
- Edit state round-trips without data loss.
- Concurrent edits are safe.
- Preview and server render are consistent within documented limits.
- Critical editing E2E tests pass.

### Phase 6 — Rendering, QA, and export

**Priority:** P0  
**Scope:**
- Render plan validation, safe FFmpeg, renderer fingerprint, leases, retries, cancellation, resource caps.
- QA gate and repair/manual review disposition.
- Arabic/English caption verification.
- Package manifest, secure downloads, retention and cleanup.

**Exit criteria:**
- Real staging render completes and passes QA.
- Output integrity and A/V/caption correctness are checked.
- Export can be downloaded by the owner and denied to another tenant.
- Crash/retry/cancel/restart scenarios pass.

### Phase 7 — Frontend end-to-end product completion

**Priority:** P0  
**Scope:**
- Complete all critical user journeys.
- Align all UI state with backend contracts.
- Upload, pipeline, editor, render, QA, export, auth, billing, and org recovery UX.
- Responsive/accessibility/localization verification.
- Browser E2E and failure-path coverage.

**Exit criteria:**
- A new user can complete the core journey without operator intervention.
- Every failure state has an actionable recovery path.
- No misleading status, fake progress, or dead-end UI remains.
- P0 browser E2E suite passes against staging.

### Phase 8 — Billing, tenancy, and operational hardening

**Priority:** P0/P1  
**Scope:**
- Entitlement enforcement, usage reservation/ledger, Stripe lifecycle if enabled.
- Organization roles and audit trails.
- Database indexes/pooling/migration validation.
- Backup/restore, retention, observability, capacity and incident runbooks.

**Exit criteria:**
- No duplicate charge or quota bypass in retry/concurrency tests.
- Tenant role matrix passes.
- Backup restore is demonstrated.
- Alerts and runbooks cover critical failure modes.

### Phase 9 — CI/CD, staging, and launch

**Priority:** P0  
**Scope:**
- Non-duplicated CI/CD, immutable artifact promotion, security and architecture gates.
- Production environment/secrets configuration.
- Real OAuth, analytics, email, storage, billing, media processing, export, and rollback tests.
- Go-live checklist and sign-off.

**Exit criteria:**
- Exact release SHA has all required checks green.
- Exact artifact digest is deployed and healthy.
- Migration and rollback are proven.
- Every mandatory go-live checklist item is checked with evidence.
- Legal/policy acquisition approval is recorded.
- Product claims match verified production capability.

### Phase 10 — Post-launch optimization

**Priority:** P2/P3  
**Scope:**
- Improve latency, render throughput, storage costs, AI spend, provider reliability, discovery quality, and editor performance using real telemetry.
- Add features only when validated by user need and operational capacity.
- Revisit service extraction only when measured bottlenecks justify it.

**Exit criteria:**
- Optimization has baseline and post-change measurements.
- No reliability or quality regression.
- Cost and performance improvements are reproducible.

---

## 14. Task register format and execution rules

Every implementation ticket must use this structure:

| Field | Required content |
|---|---|
| ID | Stable identifier, e.g. BE-035 |
| Title | Specific outcome, not vague activity |
| Priority | P0/P1/P2/P3 |
| Status | NOT_STARTED / IN_PROGRESS / IMPLEMENTED / TESTED / VERIFIED / BLOCKED / DEFERRED |
| Evidence | Commit, file, test, workflow, staging record or blocker |
| Problem | Verified defect or missing behavior |
| Scope | Included and excluded behavior |
| Affected paths | Actual repository files/directories |
| Dependencies | Prerequisite tasks/contracts |
| Implementation | Specific code and behavior changes |
| Acceptance criteria | Observable pass/fail conditions |
| Tests | Unit/integration/E2E/fault-injection/staging |
| Risks | Security, data, migration, cost, compatibility |
| Rollback | How to disable/revert safely |
| Owner | Responsible role/person |
| Target | Milestone or release |

### 14.1 Status semantics

- \`NOT_STARTED\`: no implementation evidence.
- \`IN_PROGRESS\`: work is actively being changed.
- \`IMPLEMENTED\`: code exists, verification incomplete.
- \`TESTED\`: relevant automated tests passed.
- \`VERIFIED\`: behavior demonstrated in the required environment.
- \`BLOCKED\`: external dependency/access prevents verification.
- \`DEFERRED\`: intentionally postponed with owner and rationale.

Do not promote a status because a task appears complete from its filename or a mocked test.

### 14.2 Engineering execution loop

1. Read the current code, contract, tests, and related documentation.
2. Reproduce or prove the problem before changing code.
3. Write acceptance criteria and identify compatibility/security impact.
4. Update the contract/schema first when the behavior crosses module boundaries.
5. Implement one cohesive vertical slice.
6. Add deterministic unit tests and appropriate integration/fault tests.
7. Run focused tests, workspace checks, then relevant full CI.
8. Review the complete diff for regressions, data loss, unsafe behavior, and unnecessary scope.
9. Update API docs, runbooks, readiness matrix, and this plan.
10. Merge only after required checks pass.
11. Verify the merged main SHA and deployment evidence.
12. Keep external staging checks blocked until performed.

---

## 15. Coding style and architectural patterns

### 15.1 TypeScript standards

- Strict TypeScript; avoid \`any\`. Use \`unknown\` and explicit narrowing for untrusted data.
- Explicit return types for public contracts and stable interfaces.
- Prefer discriminated unions for lifecycle states and result types.
- Validate at runtime even when TypeScript types exist.
- Avoid unsafe casts, non-null assertions, magic values, and broad catch blocks that hide failure.
- Prefer immutable/readonly values where mutation is not required.
- Use consistent kebab-case filenames and established local naming conventions.
- Keep shared types in \`packages/shared\`; never import across workspace internals through relative paths.

### 15.2 Backend patterns

Use deliberately:
- Repository pattern for persistence boundaries.
- Use Case/Application Service for business workflows.
- Ports and Adapters for provider, storage, queue, email, and renderer integration.
- State Machine for source, pipeline, render, export, billing and membership lifecycle.
- Transactional Outbox or equivalent for durable dispatch.
- Idempotency keys for retried mutations and worker side effects.
- Bounded exponential backoff with jitter for transient errors.
- Circuit breaker where a persistently failing dependency can cause cascading failure.
- Functional Core for deterministic algorithms and transformations.
- Explicit DTO/mapper layer between persistence and API.
- Strategy for interchangeable discovery/provider behavior where there is a real substitution need.

Do not add abstraction layers without a concrete coupling, testing, or operational benefit.

### 15.3 Frontend patterns

- Keep route components thin and compose page-level features.
- Keep API transport in infrastructure clients.
- Keep workflow orchestration in application hooks/services.
- Keep domain types and business predicates independent of React.
- Use controlled, typed forms with consistent validation and error presentation.
- Keep server state distinct from transient UI state.
- Centralize lifecycle and error mapping.
- Prefer accessible semantic controls and predictable keyboard behavior.
- Avoid duplicated fetch logic, duplicated enums, and global mutable state for local concerns.
- Keep optimistic updates limited to operations with safe rollback semantics.

### 15.4 Worker and media patterns

- Treat queue delivery as at-least-once.
- Validate payload and DB state before execution.
- Use per-attempt isolated temporary directories.
- Bound duration, memory, CPU, disk, concurrency, provider calls and output size.
- Use safe argument arrays, not shell-string interpolation.
- Persist output and validate it before marking work complete.
- Clean temporary files in \`finally\`.
- Never delete uncertain referenced objects.
- Record renderer/provider/model/config provenance.
- Support cancellation, heartbeat, lease expiry, retry and stale-work reconciliation.

### 15.5 Documentation and code review

Every PR must state:
- User/business impact.
- Design and affected boundaries.
- Migration and data compatibility.
- Security and tenant implications.
- Tests run and results.
- Known limitations and external blockers.
- Rollback/feature-disable plan.

Comments should explain non-obvious rationale and constraints, not restate code. Documentation must be updated alongside behavior changes.

---

## 16. Release scorecard

The release owner must maintain evidence for every domain:

| Domain | Required evidence | Launch gate |
|---|---|---|
| Product claims | PRD-to-feature traceability | P0 |
| Authentication | Real staging auth/OAuth flows | P0 |
| Authorization | Cross-tenant and role tests | P0 |
| YouTube Data API | Valid/error/quota staging evidence | P0 |
| YouTube Analytics | Eligible creator report evidence | P0 for claims relying on it |
| Authorized media | Rights-cleared source and upload evidence | P0 |
| Storage | Private access and recovery test | P0 |
| Pipeline | Durable stage/retry/reconcile evidence | P0 |
| AI/transcription | Validated output and provenance | P0 for enabled capability |
| Discovery | Evidence and quality benchmark | P0 |
| Editing | Revision and render consistency | P0 |
| Rendering | Real output and QA evidence | P0 |
| Captions | Arabic/English render spot-check | P0 |
| Export | Integrity and access-control test | P0 |
| Billing | Usage/idempotency/webhook evidence | P0 if paid plans enabled |
| Database | Migration and restore evidence | P0 |
| Infrastructure | Capacity and dependency health | P0 |
| CI/CD | Exact SHA checks and artifact digest | P0 |
| Security | Findings triage and threat-model review | P0 |
| Observability | Dashboards and actionable alerts | P0 |
| Operations | Runbooks and rollback drill | P0 |
| Legal/policy | Acquisition approval | P0 |

### 16.1 No-go conditions

Release is NO-GO if any of the following is true:

- A critical user journey is broken or materially misleading.
- Unauthorized or unverified media can enter processing.
- Cross-tenant resource access is possible or unverified.
- OAuth tokens or signed URLs can leak.
- Critical/high security findings remain untriaged without an approved exception.
- Billing or usage can be bypassed or duplicated.
- A worker crash can corrupt durable state or permanently strand user work.
- Render/export completion can be reported without verified artifacts.
- Backups cannot be restored.
- Required CI/security gates fail on the release SHA.
- Deployment health or rollback is unverified.
- Required legal/policy acquisition sign-off is missing.

---

## 17. Immediate audit follow-through

The first execution pass after adopting this plan must:

1. Re-run the repository and CI baseline against current \`main\`.
2. Reconcile the historical readiness matrix and QA bug register with current code and tests.
3. Produce a current P0/P1 issue register with exact paths and reproducible evidence.
4. Audit every frontend API client against NestJS controllers and DTOs.
5. Trace the entire source-to-export workflow through API, DB, queue, worker, storage, renderer and UI.
6. Inspect all worker lifecycle and recovery paths, not only happy-path tests.
7. Verify YouTube provider behavior and OAuth lifecycle using fixtures, then real staging accounts.
8. Review current dependency audit results and resolve/exception-track all high/critical advisories.
9. Verify architecture gate behavior and prevent new dependency violations.
10. Execute the go-live checklist in staging and record actual evidence.

The plan must evolve from evidence. New findings should be added with stable IDs; completed tasks should link to commits and tests; blocked items must name the external dependency and the capability that remains unavailable.

---

## 18. Definition of done

SpikeClip is ready to ship only when:

- The product journey is complete and truthful.
- The web application is accessible, responsive, localized, and robust under failure.
- The API enforces all business, security, tenancy, quota, and lifecycle rules.
- YouTube integration follows official API capabilities and platform policy.
- Media ingestion is authorized, validated, private, and recoverable.
- The pipeline is durable, idempotent, observable, cancellable, and reconcilable.
- Discovery is evidence-backed and quality-evaluated.
- Editing has one authoritative versioned model.
- Rendering and exports are validated and secure.
- Billing and usage are correct under retries and concurrency.
- Database migrations, backups, retention, and restore are proven.
- CI/CD is deterministic, non-duplicative, gated, and rollback-capable.
- Production secrets, provider accounts, alerts, runbooks, and ownership are ready.
- Every mandatory go-live checklist item has evidence and sign-off.

**This document is an implementation plan, not a claim that the listed work is already complete.**
