# SpikeClip Master Engineering Roadmap

**Status:** Living execution baseline  
**Last reviewed:** 2026-12-28 (UTC) — implementation status and evidence are tracked in [Backend Readiness Matrix](BACKEND-READINESS-MATRIX.md). This roadmap is not a production-release sign-off.  
**Repository:** `ahMEDhat-7/SpikeClip`  
**Default branch:** `main`

## Mission

Deliver a reliable creator workflow from project creation and authorized media ingestion through analysis, clip discovery, editing, rendering, quality checks, and export. Every user-visible capability must be real, secure, observable, testable, and recoverable.

This roadmap is an execution register, not proof that a feature exists. Mark work `IMPLEMENTED` only when code exists, `TESTED` when relevant automated tests pass, and `VERIFIED` only when the required behavior has been demonstrated. External staging requirements remain `BLOCKED` until genuinely exercised.

## Non-negotiable product constraints

- Use official YouTube APIs for supported metadata and authorized creator analytics.
- YouTube Data API and Analytics API do not expose a general-purpose downloadable video stream. Processing media must come from an authorized original upload or another explicitly approved acquisition source.
- Never use yt-dlp as a core dependency.
- Never fabricate heatmaps, retention, analytics, metadata, progress, or successful processing.
- Never process metadata-only, inaccessible, incomplete, or unauthorized media.
- Keep source media and generated assets private; enforce authorization on every resource access.
- Long-running media processing belongs in workers, not HTTP request handlers.
- Persist durable state and artifacts in PostgreSQL/object storage; Redis is coordination, not the sole source of truth.
- Every worker operation needs explicit validation, idempotency, retry policy, timeout, cancellation behavior, observability, and cleanup.

## Delivery status vocabulary

| Status | Meaning |
|---|---|
| `NOT_STARTED` | No verified implementation |
| `IN_PROGRESS` | Work is underway |
| `IMPLEMENTED` | Code exists; verification incomplete |
| `TESTED` | Relevant automated tests pass |
| `VERIFIED` | Required behavior independently demonstrated |
| `BLOCKED` | External dependency or access prevents verification |
| `DEFERRED` | Explicitly postponed with rationale |

## Programme register

### A. Backend architecture and business logic
- Audit all modules under `apps/api`: presentation, application, domain, infrastructure, repositories, providers, workers, queues, and persistence.
- Enforce dependency direction: Presentation → Application → Domain; Infrastructure implements inner-layer ports.
- Keep controllers transport-focused; put workflows in use cases and invariants in domain/application layers.
- Standardize DTO validation, response mapping, pagination, filtering, stable error codes, and correlation IDs.
- Enforce ownership, tenant scope, role permissions, and indirect-resource access on the server.
- Remove duplicated business rules, circular dependencies, dead code, oversized services, unsafe casts, and unused dependencies only after verifying runtime registration and dynamic use.
- Define transaction boundaries and explicit repository/provider contracts.

### B. YouTube and OAuth
- Audit Better Auth Google account token handling against `AuthTokenVaultService`; establish one authoritative token lifecycle and document ownership of refresh, persistence, revocation, and disconnect.
- Verify OAuth state/CSRF, callback validation, scopes, identity, channel discovery, multiple channels, encrypted token storage, refresh rotation, concurrent refresh, revoked-token recovery, reconnect, and deletion.
- Data API: channel/video metadata, duration, thumbnails, title/description, supported public statistics, pagination, caching, quota accounting, and provider errors.
- Analytics API: only authorized creator-owned reports; validate scopes, channel ownership, dates, metrics, dimensions, delayed/empty reports, provenance, and unavailable-versus-zero semantics.
- Normalize authorized retention samples without inventing missing values; preserve source and confidence.
- Make quota, timeout, retry/backoff, jitter, and provider circuit behavior explicit.

### C. Media ingestion and storage
- Define source lifecycle and enforce valid transitions.
- Validate actual file signatures, size, container, codecs, duration, streams, resolution, frame rate, corruption, rights, and ownership.
- Use private storage, unique object keys, checksums, resumable/multipart support where needed, signed URL expiry, and consistent local/MinIO behavior.
- Reconcile storage-success/database-failure, database-success/lost-response, interrupted uploads, duplicate completion, deletion during processing, storage outages, and cleanup failures.
- Do not enqueue processing until the media object is verified and the source is eligible.
- Implement orphan-object and abandoned-upload cleanup with safe read-before-delete semantics.

### D. Pipeline and workers
- Reconcile actual stage implementation and persisted stage records with `docs/PIPELINE-SPECIFICATION.md`; do not assume conceptual stages already exist.
- Document each stage's input/output schema, state transitions, artifacts, retryability, idempotency key, timeout, cancellation, progress, and failure classification.
- Workers require runtime payload validation, bounded concurrency, isolated temporary workspaces, cleanup in `finally`, heartbeat/progress, safe artifact persistence, and graceful shutdown.
- Define queue/job ID semantics, duplicate delivery behavior, retry/backoff, stalled-job recovery, dead-letter handling, and retention.
- Use a transactional outbox or equivalent durable dispatch where database state and queue intent must agree.
- Reconcile pending runs without jobs, stale stages, missing artifacts, incomplete finalization, and orphan storage.
- Maintain regression suites for source, preparation, heatmap, scene, retention, content understanding, clip render, package export, and project export workers.

### E. AI and clip discovery
- Support Arabic, Egyptian Arabic, English, and code-switching where configured; preserve word timestamps, speaker attribution, and confidence.
- Validate transcription, diarization, audio-event, silence, scene, visual, OCR, and semantic provider outputs.
- Discover topics, Q&A, narrative setup/payoff, explanations, demonstrations, humor, and contextual completeness.
- Use provider adapters, structured schemas, model/prompt provenance, budgets, timeouts, retry classification, and explicit fallbacks.
- Version scoring weights and strategy; define missing-signal behavior, confidence, duration constraints, boundary padding, overlap consolidation, and deterministic tie-breaking.
- Evaluate candidates against representative labeled media; never label inferred signals as measured retention.

### F. Editing, rendering, and exports
- Maintain one authoritative versioned editing document with typed validated commands, immutable snapshots, undo/redo, and incremental invalidation.
- Use safe FFmpeg argument arrays; never interpolate untrusted input into shell commands.
- Validate codecs, aspect ratio, crop, audio normalization, subtitle timing, Arabic RTL fonts, resource limits, progress, cancellation, and output integrity.
- Run post-render QA for duration, synchronization, black frames, silence, crop, captions, encoding, and contextual completeness.
- Support individual, batch, project, and ZIP exports as specified; enforce ownership, durable artifact persistence, signed-link expiry, history, retry, cancellation, and cleanup.

### G. Security, billing, tenancy, and data lifecycle
- Audit authentication, authorization, tenant isolation, SSRF, injection, uploads, callbacks, redirects, signed URLs, rate limits, prompt/media injection, and secret handling.
- Encrypt credentials at rest; support rotation, redaction, revocation, and deletion.
- Model usage as idempotent reserve → execute → commit/release/reconcile; protect concurrent reservations and duplicate retries.
- Verify organization membership, roles, quotas, invitations, audit trails, and ownership transfer where implemented.
- Define retention and deletion for originals, derivatives, captions, EDLs, exports, OAuth credentials, logs, audit records, and backups.

### H. Frontend and user journeys
- Verify the real journey: URL metadata → connect channel when needed → authorized original upload → rights confirmation → project → processing → progress → review → edit → render → QA → export.
- Align frontend states with backend lifecycle; avoid duplicate or contradictory enums.
- Provide accurate loading, empty, error, retry, cancel, reconnect, upload-resume, and export-expiration behavior.
- Use typed API contracts, centralized errors, duplicate-submission protection, and SSE/polling recovery.
- Add browser E2E tests for the complete journeys and important failure states.

### I. Database, infrastructure, CI/CD, and operations
- Audit Prisma relations, constraints, indexes, nullability, ownership, tenant boundaries, state invariants, query performance, pooling, and migrations.
- Use expand-and-contract migrations and test migration/restore behavior.
- Verify PostgreSQL, Redis/BullMQ (including `noeviction`), MinIO, worker resource limits, FFmpeg isolation, graceful shutdown, disk/network limits, and storage lifecycle.
- Standardize logs, metrics, traces, correlation IDs, dashboards, and actionable alerts without leaking sensitive data.
- CI should run frozen install, formatting, lint, types, unit/integration/E2E, Prisma/migration validation, architecture checks, security, builds, Docker connectivity, and smoke checks without repeating expensive work unnecessarily.
- Build once and promote the same artifact; require quality gates before deploy; document rollback and verify it.
- Complete every mandatory item in `docs/GO-LIVE-CHECKLIST.md`; unchecked release blockers remain NO-GO.

## Implementation sequence and acceptance gates

| Phase | Scope | Exit criteria |
|---|---|---|
| 0 | Repository/PR/CI stabilization | Current main, branches, PRs, checks, and baseline documented; no unreviewed changes overwritten |
| 1 | Architecture/business logic | Module map, contracts, ownership tests, architecture violations resolved or tracked |
| 2 | YouTube/media ingestion | OAuth lifecycle, metadata/analytics provenance, authorized media and recovery tests |
| 3 | Pipeline/workers | Stage contracts, idempotency, durable dispatch/reconciliation, worker failure tests |
| 4 | AI/discovery | Validated provider outputs, deterministic scoring tests, representative quality evaluation |
| 5 | Editing/render/export | Versioned EDL, safe rendering, Arabic/English caption tests, durable exports |
| 6 | Frontend journeys | End-to-end user workflows and recovery states verified |
| 7 | Security/billing/operations | Access-control, tenant, usage, backup, observability and recovery evidence |
| 8 | CI/CD/infrastructure | Non-duplicated blocking gates, deployment health, artifact promotion and rollback |
| 9 | Cleanup/release | Docs reconciled, all mandatory scorecard items tested/verified or explicitly blocked |

## Engineering workflow

1. Audit current code and documentation before refactoring.
2. Record the requirement, affected modules, risk, and acceptance criteria.
3. Define or update contracts before implementation.
4. Implement a cohesive vertical slice.
5. Add unit, integration, failure-injection, and E2E coverage appropriate to the change.
6. Run focused checks, then the full relevant CI suite.
7. Review the complete diff for security, data loss, regressions, and scope.
8. Update documentation and readiness status with evidence.
9. Open a focused PR; do not merge until required checks pass.
10. Verify the merged main SHA and deployment/production evidence where available.

## Release scorecard

Track each domain independently: backend logic, API contracts, authentication, authorization, YouTube Data API, YouTube Analytics, ingestion, storage, pipeline, workers, AI, spike detection, discovery, editing, rendering, captions, exports, billing, frontend, database, infrastructure, CI/CD, security, observability, documentation, and operations.

A release is NO-GO with unresolved critical security issues, mandatory failing checks, unsafe migrations, unverified authorization, processing of unauthorized/incomplete media, non-idempotent billing, non-recoverable critical workers, missing backup/restore evidence, or incomplete required go-live items.

## External verification boundaries

CI can prove deterministic code behavior against test infrastructure. It cannot by itself prove live Google OAuth, real YouTube account scopes, creator analytics availability, production MinIO durability, actual VPS deployment, provider billing, or a real authorized-media export. Mark these `BLOCKED` until exercised in the appropriate staging environment; do not infer success from configured credentials alone.
