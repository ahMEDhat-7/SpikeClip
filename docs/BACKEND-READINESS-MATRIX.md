# SpikeClip Backend Readiness Matrix

This is a living audit register. Statuses must be updated only with evidence. The initial entries below are an audit baseline, not a claim that the entire product has been independently verified.

## Status legend

- `NOT_STARTED`: no verified implementation.
- `IN_PROGRESS`: active work.
- `IMPLEMENTED`: code exists; required verification is incomplete.
- `TESTED`: relevant automated tests pass.
- `VERIFIED`: behavior demonstrated in the required environment.
- `BLOCKED`: external access/dependency prevents verification.
- `DEFERRED`: postponed with documented reason.

## Repository-level baseline

| Area | Initial status | Evidence / next audit |
|---|---|---|
| NestJS modular backend | IMPLEMENTED | Audit module boundaries and contracts |
| Prisma/PostgreSQL | IMPLEMENTED | Audit constraints, migrations, indexes, transactions |
| Redis/BullMQ workers | IMPLEMENTED | Audit every worker's idempotency and recovery |
| Private object storage | IMPLEMENTED | Verify production policy, durability, and failure recovery |
| Shared editing document | IMPLEMENTED | Audit API persistence and renderer integration |
| CI quality gates | TESTED | PR #41, #43, #44, #45, #46, and #47 merged. PR #44 makes CD call the same reusable CI workflow before any Docker build, publication, or deployment and removes the duplicate main-push CI run. Main CD run 52315085518 passed all CI gates and image builds; the container connectivity steps passed, but the workflow was cancelled by a subsequent main push before publication/deployment. VPS deployment remains blocked because VPS secrets are not configured. Architecture gate remains warn-only at 136 warnings/7 cycles. |
| Browser/API E2E | TESTED | PR #41 run includes successful API and browser E2E jobs; staging behavior remains separate |
| Security workflow | TESTED | PR #41 CodeQL and security audit passed; findings still require ongoing review |
| Live Google OAuth | BLOCKED | Requires configured staging app and real authorized account |
| Live YouTube Analytics | BLOCKED | Requires eligible channel, scopes, and report availability |
| Authorized original-media export | BLOCKED | Requires staging storage/database and rights-cleared media |
| VPS deployment/rollback | BLOCKED | Requires deployment environment and observed rollback drill |

## Detailed work register

| Domain | Required audit/implementation | Status | Acceptance evidence |
|---|---|---|---|
| API contracts | DTOs, response mapping, pagination, errors | IN_PROGRESS | Contract tests and OpenAPI review |
| Domain boundaries | No framework/provider leakage | IN_PROGRESS | PR #43 moved YouTube contracts into the domain and removed orphan adapters; latest architecture baseline is 136 warnings/7 cycles. Continue resolving cycles and dependency violations before making the gate blocking. |
| Ownership | Project/source/clip/export/account checks | IN_PROGRESS | Cross-user and cross-tenant denial tests |
| OAuth lifecycle | Scopes, state, refresh, revoke, reconnect, disconnect | IN_PROGRESS | Token lifecycle tests + staging OAuth |
| Token authority | Reconcile Better Auth and token vault | IMPLEMENTED | Better Auth is the sole active token authority; encryptOAuthTokens is enabled and production requires TOKEN_ENCRYPTION_KEY. PR #43 removed the unused vault path; token rotation/concurrency and live OAuth still require staging verification. |
| YouTube Data API | Metadata, pagination, cache, quota | IMPLEMENTED | Adapter tests + staging API test |
| YouTube Analytics | Authorized reports and provenance | TESTED | PR #47 connects audienceWatchRatio/relativeRetentionPerformance to project discovery with explicit fallback and provenance; automated tests pass. Eligible-channel staging verification remains blocked. |
| Media upload | Signature/size/codec/duration/rights validation | IN_PROGRESS | Invalid media and ownership regression tests |
| Object storage | Private keys, signed URLs, checksum, cleanup | IN_PROGRESS | MinIO integration and failure injection |
| Pipeline stages | Contracts, transitions, artifacts, retryability | IN_PROGRESS | Stage-by-stage matrix and integration tests |
| Queue dispatch | Durable DB-to-queue consistency | IN_PROGRESS | Outbox/reconciliation fault tests |
| Worker lifecycle | Idempotency, retries, cancellation, cleanup | IN_PROGRESS | PR #69 hardens graceful shutdown: each worker close is isolated so one rejection does not skip later handles; progress-publisher close is isolated before Redis cleanup. Automated shutdown fault-injection test and runtime restart verification remain pending. |
| AI providers | Runtime schema validation and provenance | IN_PROGRESS | Invalid-response and timeout tests |
| Spike algorithm | Deterministic scoring and boundary handling | IMPLEMENTED | Golden vectors and edge-case tests |
| Clip discovery | Completeness, evidence, confidence | TESTED | PR #47 project-pipeline retention integration and fallback tests pass. Representative labeled-media quality evaluation, confidence calibration, and production evaluation remain outstanding. |
| Editing | Versioned EDL and typed commands | IMPLEMENTED | Persistence and render round-trip tests |
| Rendering | Safe process execution and output QA | IMPLEMENTED | Real FFmpeg integration and output validation |
| Captions | Arabic RTL, English, mixed scripts | IN_PROGRESS | Font/render golden tests |
| Exports | Durable artifact, ownership, signed link, recovery | TESTED | PR #46 adds ambiguous upload/DB commit recovery and three worker lifecycle regression tests; CI passes. Real staging export, authorization, signed-download, and retention checks remain blocked. |
| Billing | Reservation/commit/release idempotency | IN_PROGRESS | Concurrent and duplicate-operation tests |
| Tenancy | Organization and resource boundaries | IN_PROGRESS | Cross-tenant authorization suite |
| Data retention | Source/derived/export/credential deletion | IMPLEMENTED | Retention worker tests + staging lifecycle |
| Observability | Logs, metrics, tracing, alerts | IN_PROGRESS | Dashboard and alert verification |
| Backups | Backup, restore, integrity drill | IMPLEMENTED | CI backup/restore job; production restore still required |
| CI/CD | Non-duplicated checks, artifact promotion, rollback | IMPLEMENTED | PR #44 makes CD call reusable CI before Docker build/publish/deploy and removes duplicate main-push CI. Main workflow is exercising the new gate; artifact promotion, VPS deployment, and rollback still need observed staging evidence. |

## Required audit record per module

For each backend module, record:
1. Responsibility and public contracts.
2. Dependencies and architecture direction.
3. Persistence and transaction boundaries.
4. Authorization and tenant scope.
5. External side effects.
6. State transitions and invariants.
7. Failure/retry/idempotency behavior.
8. Unit, integration, E2E, and fault-injection coverage.
9. Logs, metrics, and correlation identifiers.
10. Outstanding risks and status evidence.

## Exit criteria

No domain is `VERIFIED` until its acceptance evidence is linked to passing tests or a documented staging exercise. Keep external blockers visible; do not turn them green because credentials are present or a mock test passes.
