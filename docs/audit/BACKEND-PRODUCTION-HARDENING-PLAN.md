# SpikeClip Backend Production Hardening & Improvement Plan

**Status:** Audit baseline and implementation plan  
**Branch audited:** main  
**Commit audited:** 0ba805c264b368706e2284eb45f2857a43700826  
**Audit date:** 2026-12-29

> This is a plan, not a claim that the work is complete. Existing code and tests are authoritative. Preserve sound subsystems and harden their operational contracts; do not rewrite the backend wholesale.

## 1. Executive assessment

SpikeClip already has a substantial backend: NestJS modular monolith, Prisma/PostgreSQL, Better Auth, Redis/BullMQ, project pipeline orchestration, media ingestion, FFmpeg, transcription/AI providers, versioned edit documents, render leases and QA, organization tenancy, billing, YouTube integrations, object storage, retention, metrics and CI.

**Recommended target:** keep a modular monolith with independently runnable API, worker and maintenance processes. Do not split into microservices as the first response. Prioritize persistence/queue consistency, process lifecycle, authorization, media side effects and operational verification.

### 1.1 Source-level findings

| ID | Finding | Priority | Evidence |
|---|---|---:|---|
| BE-01 | Prisma connection failure is caught and startup continues. The API can become available without its primary database. | P0 | apps/api/src/infrastructure/database/prisma.service.ts |
| BE-02 | Worker initialization can partially succeed before an exception; reconnect does not first guarantee cleanup of already-created handles. | P0 | apps/api/src/infrastructure/workers/index.ts |
| BE-03 | HTTP listen, worker readiness, dependency readiness and shutdown are not one coordinated lifecycle. Shutdown stops workers then process.exit, rather than closing Nest and every managed client. | P0 | apps/api/src/main.ts |
| BE-04 | Pipeline recovery is a one-time startup pass capped at 100 active runs. A larger backlog is not guaranteed to be fully reconciled. | P0 | application/services/pipeline-orchestrator.ts |
| BE-05 | Durable DB creation and BullMQ dispatch are separate operations. A crash between commit and enqueue needs guaranteed reconciliation. | P0 | pipeline-orchestrator.ts; presentation/v1/v1.service.ts |
| BE-06 | HTTP logging writes request.url including query strings; signed-download signatures and other sensitive values can leak into logs. | P0 | presentation/interceptors/logging.interceptor.ts |
| BE-07 | ConfigModule is global, but there is no central typed runtime schema for all backend environment variables. | P0 | infrastructure/config/config.module.ts; apps/api/.env.example |
| BE-08 | No dedicated processed Stripe webhook event ledger exists in the current Prisma schema; retries and out-of-order events need explicit idempotency/reconciliation. | P1 | presentation/payments/payments.service.ts; prisma/schema.prisma |
| BE-09 | Organization workflows contain multi-step mutations and check-then-write invariants that need concurrency-safe transactions. | P1 | application/services/organization.service.ts |
| BE-10 | Health combines dependency checks and queue-depth heuristics in one public endpoint; worker readiness is not represented independently. | P1 | health/health.service.ts; health/health.controller.ts |
| BE-11 | Architecture scan is warn-only; repository map records module cycles and presentation-to-infrastructure coupling. | P1 | .dependency-cruiser.cjs; docs/repo-map/HOTSPOTS.md |
| BE-12 | Deployment has overlapping Compose API/web/Nginx and host systemd API/web + host Nginx paths. The supported topology must be unambiguous. | P1 | docker-compose.yml; scripts/prod.sh; scripts/deploy-vps.sh; deploy/*.service |

### 1.2 Preserve

- Better Auth as the single session authority and encrypted OAuth-token storage.
- ProjectAccessService and tenant-scoped repository direction.
- Rights-gated authorized-original-media uploads; official YouTube APIs for supported metadata and creator analytics, not general video downloads.
- Staged media-asset persistence with compensation on failed DB commit.
- EditDocumentV1, immutable edit revisions, command validation, render dedupe, DB-backed render leases/global slots and render QA.
- BullMQ worker classes, persisted pipeline stages, bounded retry and retention records.
- Existing unit/API/browser E2E, Prisma validation, backup-drill, security and Docker connectivity CI.

## 2. Scope and engineering rules

### In scope
1. API bootstrap, config and process lifecycle.
2. Authentication, OAuth credentials and authorization.
3. Tenant boundaries, organizations and audit.
4. PostgreSQL schema, repositories, migrations and transactions.
5. Queue contracts, outbox, worker lifecycle, retries and recovery.
6. Upload, media validation, storage, FFmpeg, transcription and AI providers.
7. Pipeline, editing, rendering, exports and downloads.
8. Billing, quotas, usage and webhooks.
9. Retention, deletion, backup and restore.
10. Health, metrics, logs, tracing, alerts, CI/CD and deployment.

### Out of scope
- Frontend redesign.
- Replacing discovery/spike algorithms without measured evidence.
- Microservice rewrite.
- WebCodecs/WebGPU rendering; server FFmpeg remains the supported path.
- Direct social publishing unless separately approved.
- Unauthorized downloading, scraping or bypassing platform restrictions.

### Non-negotiable rules
- Strict TypeScript; do not introduce any.
- Runtime-validate HTTP, env, queue, provider, AI, media and persisted external payloads.
- Presentation → Application → Domain; infrastructure implements inner-layer ports.
- No long media processing in HTTP handlers.
- Every expensive operation is idempotent, bounded, observable and recoverable; cancellable where feasible.
- PostgreSQL is durable source of truth; Redis/BullMQ is dispatch/coordination, not the only record.
- Do not report completion before output validation and durable persistence.
- Private media by default; authorize before object reads or signed URL issuance.
- Never build shell commands from user/model/provider values.
- Mark VERIFIED only with repeatable tests or staging evidence.

## 3. Target runtime architecture

### API process
Own HTTP, auth, authorization, DTO validation, short transactions, read APIs, upload-session control and durable job/run + outbox creation. It must not run FFmpeg or long AI work and must not start compute workers by default.

### Worker process
Own queue consumption, payload validation, durable work claiming, heartbeats, cancellation, progress, artifact commit and recovery. Add a documented worker-only entrypoint that does not bind an HTTP port. Keep worker classes network, compute, render and package; production must explicitly select classes instead of relying on the current default of all.

### Scheduler/maintenance process
Own retention, stale-work reconciliation, outbox relay, orphan cleanup and usage rollups. Use durable DB leases/advisory locks for singleton maintenance tasks, not only in-memory timers.

### Dependency direction
Controllers → application use cases → domain ports. Infrastructure implements ports. Nest module files compose adapters; runtime application code must not reach through presentation into infrastructure.

## 4. Workstream A — startup, configuration and lifecycle (P0)

### A1. Central environment schema
**Files:** infrastructure/config, apps/api/.env.example, main.ts and module constructors.

- Parse one Zod environment schema once at bootstrap; inject typed configuration rather than reading process.env in arbitrary services/module-level singletons.
- Separate required, optional and feature-gated variables.
- Validate URLs, origins, ports, integer bounds, enums, worker classes, timeouts, storage driver, provider credentials, encryption keys and production secret strength.
- Reject known development defaults in production; never echo secret values in validation errors.
- Keep .env.example complete and add a CI check for schema/documentation drift.

**Acceptance:** invalid/missing production config fails before listening; schema tests cover all branches; no secret value appears in errors.

### A2. Fail-fast database and managed auth client
**Files:** prisma.service.ts, better-auth.config.ts, main.ts.

- Remove catch-and-continue from PrismaService.onModuleInit; DB failure must reject startup.
- Consolidate Better Auth's module-level PrismaClient with the managed app lifecycle or expose an explicit shared client provider.
- Disconnect every Prisma client on shutdown.
- Use bounded startup retry with backoff/jitter if desired, then exit non-zero.
- Keep migrations as a controlled release step, not per-replica startup work.
- Document connection-pool budget including the dedicated render-slot client.

**Acceptance:** DB unavailable means API never becomes ready; no unmanaged Prisma clients remain after SIGTERM.

### A3. Split bootstrap and graceful shutdown
**Files:** main.ts, app.module.ts, workers/index.ts and new worker bootstrap.

- Separate bootstrapApi and bootstrapWorker; API must not implicitly start all workers.
- Validate worker class selection before constructing workers.
- Make worker startup atomic: track handles; on any failure close all partial handles before retry/fail.
- Add explicit states: starting, ready, degraded, stopping, stopped.
- Readiness requires dependencies and role-specific workers to be ready.
- SIGTERM/SIGINT: stop accepting requests/jobs, bounded drain, cancel/kill subprocesses after deadline, close workers/queues/Redis/Prisma/HTTP server, then exit.
- Make repeated signals idempotent; remove unconditional process.exit before Nest lifecycle cleanup.

**Acceptance:** partial-start failure closes each created handle exactly once; API-only binds HTTP but no workers; worker-only binds no HTTP; shutdown fault test exits within deadline.

## 5. Workstream B — queues and durable execution (P0)

### B1. Transactional outbox
**Files:** Prisma schema/migrations, pipeline orchestrator, v1 render enqueue, queue services.

- In one DB transaction create/update durable run/job and outbox row (event type, aggregate, schema version, dedupe key, payload, availability).
- Relay claims rows with SKIP LOCKED or lease/CAS, publishes deterministic BullMQ job IDs, then marks delivery.
- Reconcile ambiguous publish outcomes; duplicate delivery must be harmless.
- Persist attempts, last error, next attempt, delivered timestamp and dead-letter state.
- Alert on oldest pending age and dead-letter count.

**Acceptance:** crash after DB commit/before publish eventually dispatches; crash after publish/before ack safely duplicates; Redis outage does not lose committed work; multi-relay safe.

### B2. Versioned queue contracts
**Files:** all infrastructure/workers, producers, shared/domain queue contracts.

For each queue define strict runtime payload schema, tenant/aggregate IDs, idempotency key, worker class, concurrency, timeout, retry taxonomy, cancellation, progress, artifact contract and cleanup. Replace permissive string-only guards with enum/schema validation before DB or storage access.

**Acceptance:** malformed/obsolete payloads fail permanently without side effects; every queue has contract and duplicate-delivery tests.

### B3. Recovery and reconciliation
**Files:** pipeline-orchestrator.ts, pipeline.worker.ts, render worker/repositories, scheduler.

- Paginate/batch until all eligible runs are examined; do not cap recovery at one first-100 page.
- Run periodic reconciliation, not startup-only recovery.
- Detect stale leases across pipeline, render, export and package work.
- Compare DB and BullMQ state; re-enqueue missing work, repair stale states, quarantine irreconcilable records.
- Never reset a valid live lease.
- Record recovery reason and expose operator-safe audited retry actions.

**Acceptance:** >100 and >1,000 run backlog tests; kill workers at every stage boundary; Redis restart/flush recovery; stale worker cannot commit after lease takeover.

### B4. State machine and cancellation
**Files:** pipeline-orchestrator.ts, pipeline-stages.ts, pipeline.worker.ts and schema.

- Centralize legal transitions and enforce with compare-and-set.
- Require idempotency key for expensive client-created pipeline runs.
- Record attempts, stage version, heartbeat/start/end, sanitized error class.
- Propagate cancellation between stages and into provider/FFmpeg calls where possible.
- Prevent late workers from advancing cancelled/terminal runs.
- Freeze settings and provider/model/version provenance per run.
- Commit stage completion only after output integrity and durable persistence.

**Acceptance:** race tests for cancel/complete, retry/recovery, duplicate start/stage; cancellation stops new work and active subprocesses within bound.

### B5. Worker resource budgets
**Files:** worker-classes.ts, workers, render, deployment units.

- Separate network, compute, render and package roles.
- Conservative production concurrency; per-attempt temp directories; bounded disk, CPU, memory, process count, duration and output size.
- FFmpeg process registry for cancellation/shutdown.
- Backpressure when disk/RAM/queue saturation thresholds are reached.
- Per-tenant fairness; preserve DB-backed global render slots.

**Acceptance:** concurrency load test and fault injection for disk-full, OOM/kill, timeout, Redis outage and restart.

## 6. Workstream C — persistence and tenancy (P0/P1)

### C1. Schema and migrations
**Files:** schema.prisma, migrations, repositories.

- Review every FK/delete policy against retention and artifact ownership.
- Add compound indexes for tenant filters, status/createdAt scans, reconciliation and retention.
- Use enums/check constraints for lifecycle strings where compatible.
- Enforce exactly-one-owner semantics for personal vs organization projects.
- Review uniqueness for provider accounts, webhook IDs, idempotency and storage assets.
- Review BigInt/Decimal/Float choices for bytes, currency and durations.
- Test migrations from empty DB and prior-release snapshot; measure lock duration.
- Use expand → backfill → verify → contract; no destructive migration without backup and forward/rollback plan.

**Acceptance:** Prisma validation, migration upgrade tests and query-plan review pass.

### C2. Uniform tenant authorization
**Files:** ProjectAccessService, all project/source/scene/clip/edit/render/export/org controllers/services/repositories.

- Inventory every route and required capability.
- Resolve ownership before mutation, provider call, export or signed URL.
- Prefer tenant-scoped repository methods over global fetch + ad hoc checks.
- Apply same rules to nested resources and background jobs.
- Keep documented 404/403 behavior.
- Add cross-tenant IDOR tests for every resource family.

**Acceptance:** user A cannot read/mutate/render/export/sign/delete user B's resources; org role matrix verified.

### C3. Organization invariants
**Files:** organization.service.ts and organization/invitation/project repositories.

- Create org + initial owner in one transaction.
- Make last-owner protection atomic; current count-then-write is race-prone.
- Transfer projects + delete org atomically or via durable resumable workflow.
- Invitation create/accept/revoke/expire must be atomic and single-use.
- Store invitation token hash only; never log or return token on read.
- Decouple email delivery with retryable outbox.
- Audit every privilege and ownership transition.

**Acceptance:** concurrent demotion/removal cannot leave org ownerless; duplicate accept is idempotent; failures cannot orphan projects.

### C4. Architecture boundaries
**Files:** presentation, application, domain, dependency-cruiser config.

- Remove presentation-to-infrastructure repository imports through application use cases and domain ports.
- Move queue payload/record types out of infrastructure where inner layers depend on them.
- Break cycle families documented in docs/repo-map/HOTSPOTS.md.
- Add presentation-no-direct-database rule.
- Promote architecture rules from warn-only to blocking after baseline is clean.

**Acceptance:** no file-level cycles and no new application→presentation/infrastructure implementation dependencies.

## 7. Workstream D — auth, security and privacy (P0/P1)

### D1. Authentication lifecycle
**Files:** Better Auth config/guard, auth service, SECURITY-AUTH.md.

Verify session creation/rotation/expiry/revocation and cookie flags; CSRF/origin checks; OAuth state/PKCE/redirect allowlist; YouTube scopes, refresh-token rotation/concurrency, reconnect/disconnect/revoke; encryption-key rotation; email verification/reset/invitation delivery; account deletion and credential revocation; login/reset/OAuth rate limits.

**Acceptance:** real staging Google OAuth, expired/revoked/rotated token tests, CSRF/CORS tests and no credential leakage.

### D2. Logging and error handling
**Files:** logging.interceptor.ts, exception.filter.ts, main.ts, provider adapters.

- Log route template, method, status, duration and correlation ID, not raw query string.
- Redact authorization, cookies, signed URLs, tokens, email and upload metadata.
- Propagate request ID through outbox → queue → worker → provider → artifact.
- Structured logs; stable client error codes; no stack/path/SQL/provider body/credential in responses.
- Keep detailed diagnostics only in access-controlled logs.

**Acceptance:** log-redaction tests include signed URL, OAuth code/state, bearer token and cookie fixtures.

### D3. Rate limits and abuse
- Use distributed rate-limit storage or edge enforcement for multi-replica deployments.
- Separate policies for auth, upload, analysis, render, export and invitations.
- Apply per-user and per-IP burst/sustained limits and concurrent-job quotas.
- Fail closed for spend-sensitive operations if quota accounting is unavailable.

**Acceptance:** multi-replica shared-limit test and documented limiter outage behavior.

### D4. Upload/media security
**Files:** source.service.ts, upload middleware, storage, FFmpeg/probe.

- Enforce body and multipart limits on every route.
- Validate actual container/signature, codecs, stream count, duration (3-hour cap), dimensions, fps and malformed media; never trust MIME/extension.
- Quarantine/probe before promoting to private canonical key.
- Generate keys server-side; prevent traversal/symlink/path abuse.
- If URL fetch exists, block SSRF/private/link-local/metadata IPs, unsafe redirects and unbounded response sizes. Do not add general YouTube downloads.
- Bound parser/probe resources; clean abandoned uploads.
- Resumable uploads only via a separately versioned server-enforced contract.

**Acceptance:** spoofed MIME, malformed container, oversize, long duration, traversal, SSRF, disk exhaustion and cancellation tests.

## 8. Workstream E — storage and retention (P1)

### E1. Storage contract
**Files:** storage.interface.ts, local/minio adapters, storage.module.ts, staged-media-asset.service.ts.

- One contract for upload, stream read, stat/head, copy/promote, delete, signed URL and health.
- Private bucket policy; generated tenant/project-scoped immutable keys.
- Verify byte count and SHA-256 before artifact completion.
- Stream large files; avoid full source buffering.
- Separate temporary/durable prefixes and lifecycle policy.
- Production must explicitly use durable storage; never silently fall back to local /tmp.
- Provision bucket policy outside app startup where possible.

**Acceptance:** MinIO integration tests for interrupted upload, checksum mismatch, duplicate write, read/delete failure and private access.

### E2. Object/DB reconciliation
- Persist upload intents/staged metadata.
- Reconcile uploaded objects without DB rows and DB rows with missing objects.
- Delete only after proving no live artifact/job/export/retention record references the key.
- Dry-run, bounded batches, metrics and audit.
- Include all new asset tables in project deletion snapshots.

**Acceptance:** fault-injected DB/storage failures converge without deleting referenced objects.

### E3. Retention/deletion
**Files:** retention-sweep.ts, retention worker, project deletion, schema.

- Cover source/proxy/audio/thumbnail, render/export, transcripts/content maps, audit, OAuth credentials and account deletion.
- Verify 30-day source, 90-day render and 365-day audit windows against approved product decisions.
- Make failures bounded and observable; expose backlog age, failure count and bytes deleted.
- Add legal hold/user deletion semantics if required.
- Keep deletion resumable/idempotent.

**Acceptance:** time-controlled tests and staging project-delete → snapshot → purge → object-gone lifecycle.

## 9. Workstream F — AI, YouTube and video processing (P1)

### F1. Provider standards
**Files:** infrastructure/external, infrastructure/youtube, scene generation.

- Typed port + runtime response schema.
- Connect/read/total timeout, bounded jittered retries, retry classification and circuit breaker where useful.
- Central quota/cost reservation and usage commit/release.
- Record provider/model/version/input hash/duration/cost/provenance.
- Redact provider errors and treat model output as untrusted.
- Never fabricate missing analytics, transcript, progress or fallback evidence.

**Acceptance:** malformed schema, empty result, invalid timestamps, 429/5xx and timeout tests.

### F2. YouTube
- Verify account ownership and scopes on every call.
- Centralize refresh and handle concurrent refresh.
- Reserve quota before call and reconcile actual cost where known.
- Validate pagination/provider response and cache safe metadata with explicit TTL.
- Separate public metadata API key from user-authorized creator analytics.
- Preserve rule: official YouTube APIs are not general-purpose video download endpoints.

**Acceptance:** eligible-channel staging validates scopes, analytics availability, ownership and quota exhaustion.

### F3. Transcription
- Deterministic chunking/overlap and timestamp offsets for long audio.
- Enforce provider size/duration limits.
- Validate monotonic, in-range word/segment timestamps.
- Record language, confidence where available, diarization support and model provenance.
- Golden fixtures for Arabic RTL, English and code-switching.
- No raw transcript logs by default.
- Idempotency by source hash + provider/model/config version.

**Acceptance:** Arabic/English/mixed/no-speech/long/malformed fixtures and deterministic reuse.

### F4. FFmpeg
**Files:** ffmpeg.service.ts, filter-graph-builder.ts, render executor/processor/config.

Preserve argument arrays and no-shell execution. Add unique attempt workspaces, path allowlists, stream/dimension/fps/output-size checks, process registry, bounded stderr, ffprobe + checksum before commit, pinned renderer fingerprint, verified font hashes and golden render tests.

**Acceptance:** real FFmpeg tests for Arabic shaping, safe areas, aspect ratio, audio, corrupt input, cancellation, timeout, disk full, missing binary/font and invalid output.

## 10. Workstream G — billing, budget and usage (P1)

**Files:** payments service/controller, budget.service.ts, usage.service.ts, repositories and Prisma schema.

- Add StripeWebhookEvent ledger keyed by Stripe event ID with received/processing/processed/failed, attempts and safe error.
- Verify raw-body signature before mutation; process idempotently.
- Handle out-of-order events by reconciling current Stripe subscription state.
- Make customer creation/binding concurrency-safe.
- Replace fixed checkout idempotency semantics with a client operation key or request-scoped key.
- Validate price IDs/plan mapping at startup; no placeholder price IDs in production.
- Use atomic quota reserve/commit/release; concurrent requests must not overspend.
- Use Decimal/integer micros for money, not Float.
- Make usage events append-only/idempotent and roll up from durable events.
- Reconcile local plans with Stripe; define trialing/past_due/unpaid/canceled behavior.
- Define downgrade behavior without unexpectedly deleting user assets/jobs.

**Acceptance:** duplicate/delayed/out-of-order webhooks, concurrent checkout, quota race and Stripe test-mode lifecycle all pass.

## 11. Workstream H — API contracts and observability (P1)

### H1. API contract
- Treat v1 as forward contract; avoid new legacy routes without explicit exception.
- Document auth/capability, schemas, errors, pagination and rate limits.
- Generate OpenAPI in CI and diff breaking changes.
- Stable problem-details errors; cursor pagination for large lists.
- Idempotency for expensive creates; standardize date/time and BigInt serialization.
- Deprecate legacy routes only after frontend migration and telemetry.

### H2. Health/readiness
**Files:** health/**, main.ts, worker registry.

Separate /health/live (process only) and /health/ready (DB, Redis/queue, required storage and role-specific worker readiness). Keep diagnostics authenticated; do not expose queue counts/internal dependency detail publicly. Short timeouts and no load spikes.

**Acceptance:** DB/Redis/storage down, queue saturated and worker absent each map to documented readiness; deployment checks readiness and deployed SHA.

### H3. Metrics/tracing/alerts
**Files:** metrics/**, Sentry, logging, worker registry.

Add bounded-cardinality metrics for HTTP route latency/errors, DB pool/query, queue depth/oldest age, worker saturation/retries/leases, uploads/storage/orphans, FFmpeg/QA, provider quota/cost, outbox backlog and retention. Never label by user/project/clip ID, URL or arbitrary provider text. Add correlation IDs and alert runbooks.

**Acceptance:** dashboards/alerts are verified before production; metrics token is never logged.

## 12. Workstream I — deployment, CI/CD and backups (P0/P1)

### I1. One production topology
Current repository has Compose Postgres/Redis/MinIO plus Compose API/web/Nginx, host systemd API/web and host Nginx. Select one supported topology and remove conflicting paths.

**Recommended small-VPS target:** Compose for Postgres/Redis/MinIO with persistent volumes; API-only systemd service; separate worker service(s) with explicit WORKER_CLASSES; web systemd; host Nginx as sole public edge. Do not run duplicate Compose API/web/Nginx at the same time. If container-only is selected, Compose must become the sole source of truth instead.

### I2. Deployment correctness
**Files:** scripts/deploy-vps.sh, scripts/prod.sh, deploy/setup.sh, deploy/*.service, docker-compose.yml, .github/workflows/cd.yml.

- Pin artifacts by commit SHA/image digest; do not deploy mutable latest.
- Build once and promote tested artifact; avoid rebuilding a different tree on VPS.
- Run migrations as a single release step.
- Deploy API/worker/web/scheduler roles independently with health gates.
- Keep secrets root-owned; never print DATABASE_URL.
- Reject development fallback passwords in production; use durable storage.
- Match Nginx upstreams to chosen topology.
- Add deployment lock, release SHA/migration record and explicit rollback policy.
- Smoke-test auth, DB, Redis, storage, queue dispatch and a small rights-cleared job.

**Acceptance:** clean staging host deploy works; failed migration/build/health leaves previous app healthy or gives explicit recovery steps; real rollback drill passes.

### I3. Constrained staging resource policy
For a 6 GB / 2-core host: API-only process; one compute/render job at a time initially; low network/package concurrency; resource caps; no parallel 1080p renders; build on CI if VPS memory constrained; pause new jobs below disk threshold; staging-only data and rights-cleared fixtures.

### I4. Backup/restore
**Files:** backup-db.sh, restore-db.sh, backup-drill.sh, runbook.

Encrypted off-host DB backups, object backup/versioning, restore verification, explicit RPO/RTO, migration-aware restore and DB/object consistency checks.

**Acceptance:** scheduled restore drill records elapsed time; backup is valid only after successful restore.

## 13. Testing strategy and quality gates

**Unit:** state machines, validators, quotas, auth policies, retry classification, sanitization, deterministic media/edit logic, config and worker selection.

**Integration:** real PostgreSQL migrations/repositories; Redis/BullMQ duplicate delivery/stalled jobs; MinIO upload/read/delete/checksum; Better Auth session/OAuth; Stripe ledger/concurrency; FFmpeg fixtures.

**E2E:** register/sign-in/verify/reset/revoke; project → rights-confirmed upload → pipeline → recovery/cancel → review → edit → render/QA → download/export; organization role matrix; billing lifecycle; retention/deletion.

**Fault injection:** DB unavailable at boot/during job; Redis outage before/after publish; worker killed at each stage; duplicate/out-of-order jobs; lost lease/cancel race; MinIO failure at upload/commit/delete; disk full; FFmpeg timeout/missing binary/corrupt media; provider timeout/429/invalid response; SIGTERM during request/render/package; migration failure.

**CI gates:** retain current lint/typecheck/unit/API E2E/browser E2E/Prisma/security/backup/Docker connectivity. Add worker lifecycle/recovery, outbox crash-window, log-redaction, env-schema, OpenAPI diff and migration-upgrade tests. Promote architecture rules to blocking once baseline violations are resolved. Keep live provider tests as explicit staging workflows.

## 14. Phased implementation sequence

### Phase 0 — reproducible baseline
Confirm main SHA; capture CI/test counts; inventory routes/auth capabilities and queues/workers; capture schema/migration/dependency graph; confirm deployment topology and env inventory. No behavior changes.
**Exit:** evidence baseline and updated readiness matrix.

### Phase 1 — startup/shutdown safety (P0)
Central config; fail-fast DB; managed auth Prisma; API/worker entrypoints; atomic worker startup; readiness; graceful shutdown; log redaction.
**Exit:** startup/shutdown fault tests pass; API and worker run independently.

### Phase 2 — durable queue execution (P0)
Outbox; strict payload schemas; full paginated + periodic recovery; CAS state machine; required idempotency; cancellation/resource budgets.
**Exit:** crash-window, duplicate, >100 backlog, Redis restart and stale lease tests pass.

### Phase 3 — data/tenant correctness (P0/P1)
Schema/index/migration review; tenant repository boundary; transactional org invariants; invitation hash/single-use; architecture cleanup.
**Exit:** cross-tenant matrix and concurrent organization tests pass.

### Phase 4 — media/storage integrity (P1)
Upload quarantine/validation; storage policy/checksums/reconciler; isolated workspaces; FFmpeg limits; retention and orphan cleanup.
**Exit:** media/storage fault injection and staging retention drill pass.

### Phase 5 — billing/provider reliability (P1)
Stripe event ledger/reconciliation; atomic usage; provider timeout/retry/provenance; YouTube refresh/quota; ASR chunking.
**Exit:** Stripe test-mode and provider fault suites pass.

### Phase 6 — operations/release hardening (P1)
Readiness, metrics, traces, alerts, single deployment topology, artifact promotion, encrypted backup, real restore/rollback drills, blocking architecture gates.
**Exit:** staging sign-off with recorded evidence.

### Phase 7 — measured optimization (P2)
Query/index tuning, fair scheduling, provider/cost optimization, legacy route retirement and capacity testing.
**Exit:** measured performance/cost targets met without weakening correctness.

## 15. Deliverables and file ownership

| Deliverable | Main files/directories | Dependency |
|---|---|---|
| Runtime config schema | infrastructure/config/**, .env.example, main.ts | None |
| Managed DB/auth lifecycle | prisma.service.ts, better-auth.config.ts, auth.module.ts | Config |
| API/worker bootstrap split | main.ts, worker bootstrap, workers/index.ts | Config |
| Worker registry/atomic startup | workers/**, render/** | Bootstrap |
| Outbox | Prisma schema/migration, queue service, pipeline/render producers | Data baseline |
| Queue contracts | shared/domain schemas, all worker files | Outbox |
| Recovery/reconciliation | pipeline orchestrator/worker, render, scheduler | Outbox |
| Tenant correctness | organization/project/source/clip/export services/repos | Data baseline |
| Auth/token lifecycle | Better Auth, YouTube adapter, security tests | Managed DB |
| Upload/media integrity | source service, middleware, storage, FFmpeg | Config/storage |
| Storage reconciler | storage adapters, staged asset, media repository | Data baseline |
| Stripe event ledger | payments, schema/migration | Data baseline |
| Atomic budget/usage | budget/usage/auth services and repos | Data baseline |
| Health/observability | health, metrics, logging, Sentry, worker registry | Lifecycle |
| Deployment topology | Compose, systemd, Nginx, scripts, CD workflow | API/worker roles |
| Restore/rollback drill | backup scripts, runbook, CI | Deployment |

## 16. Definition of done / production gates

### Reliability
- [ ] Required dependency outage prevents readiness.
- [ ] API and worker roles independently deployable/observable.
- [ ] Every queue has schema, idempotency, bounded retry, timeout, cancellation and recovery.
- [ ] Outbox survives all crash windows.
- [ ] Stale work/orphans reconcile without deleting live data.
- [ ] Shutdown drains or safely requeues work.

### Data and tenancy
- [ ] Migrations tested from prior release data.
- [ ] Every resource operation enforces tenant authorization.
- [ ] Organization invariants hold under concurrency.
- [ ] Billing/usage mutations are atomic/idempotent.
- [ ] Retention/account deletion cover every data class.

### Security and media
- [ ] Production config rejects weak/default secrets.
- [ ] Logs contain no tokens/cookies/signed URLs/private query params.
- [ ] OAuth tokens encrypted, refresh/revoke tested and rotatable.
- [ ] Upload/media parsers bounded and validate actual content.
- [ ] Storage private; signed URLs short-lived and authorized.
- [ ] FFmpeg shell-free, bounded, cancellable and isolated.
- [ ] Outputs probed/checksummed/QA-validated before completion.
- [ ] Arabic RTL, English and mixed-script golden tests pass.

### Operations
- [ ] Liveness/readiness distinct.
- [ ] Queue/worker/DB/storage/provider/cost/retention metrics monitored.
- [ ] Alerts and runbooks exist.
- [ ] One deployment topology is used.
- [ ] CI passes on release SHA.
- [ ] Staging deploy, migration, rollback and restore drills actually run.
- [ ] Domain/TLS/secrets/storage durability/backup/provider credentials verified.

No item is VERIFIED from code inspection, mocked test, green build or skipped deployment alone.

## 17. Current verification status and audit limitations

At the audited SHA, GitHub reports successful checks for lint/typecheck, unit tests, API E2E, browser E2E, Prisma validation, security audit, backup/restore CI drill, Docker builds and container connectivity.

**Deployment caveat:** the Deploy to VPS check reports success, but the workflow explicitly skips deployment when VPS_HOST or VPS_SSH_KEY is absent. A green check is therefore not evidence of a real VPS deployment, live migration, live health gate or rollback drill.

The repository contains prior audit/readiness documents; they are historical inputs and must be reconciled with current code and new evidence. This pass inventoried all 904 repository tree entries and all 277 backend source paths, and deeply reviewed high-risk bootstrap/config/auth, Prisma, pipeline, workers, render, billing, organizations, storage, FFmpeg/transcription, health/logging, deployment and CI paths. It does **not** claim a manual line-by-line review of all 277 backend files or external staging verification. Continue the file-level audit through remaining controllers, DTOs, repositories, migrations and workers while implementing each workstream.
