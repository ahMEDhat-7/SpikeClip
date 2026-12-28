# SpikeClip Engineering Standards

These standards apply to new work and to touched code. Existing code should be migrated incrementally with tests; do not perform broad rewrites without evidence.

## Architecture and dependencies

- Keep a modular monolith with independently scalable workers unless measured operational needs justify service extraction.
- Dependency direction: Presentation → Application → Domain. Infrastructure implements ports owned by inner layers.
- Domain code must not import NestJS, Prisma, BullMQ, provider SDKs, or storage/rendering implementations.
- Controllers validate/translate transport data and delegate; application use cases coordinate workflows; domain code owns business invariants.
- Define explicit ports for persistence, storage, YouTube, AI, transcription, rendering, and messaging.
- Prefer composition and cohesive modules. Do not create abstractions that have no real substitution, testing, or coupling benefit.
- Never run long media processing inside an HTTP request.

## TypeScript

- Keep strict compiler settings enabled.
- Do not introduce `any`; use `unknown` for untrusted values and narrow explicitly.
- Validate runtime inputs even when compile-time interfaces exist.
- Use discriminated unions for lifecycle/state variants.
- Use readonly data where mutation is not intended.
- Give public contracts explicit return types.
- Avoid unsafe assertions and non-null assertions; justify and guard exceptional cases.
- Avoid magic values and broad catch blocks that hide failure.
- Keep shared types in the appropriate package and avoid cross-package relative imports.

## Naming and files

| Element | Convention |
|---|---|
| Classes, interfaces, types, enums | PascalCase |
| Functions, methods, variables | camelCase |
| Constants | UPPER_SNAKE_CASE |
| Files/directories | kebab-case |
| Tests | Existing workspace convention, generally `*.spec.ts` |
| Environment variables | UPPER_SNAKE_CASE |

Follow local conventions where a workspace already has an established, consistent pattern; do not churn names without benefit.

## Runtime contracts

Validate at every untrusted boundary:
- HTTP requests, query parameters, headers, and webhooks.
- Environment variables and configuration.
- Queue/job payloads.
- YouTube and other provider responses.
- AI/LLM structured output.
- Uploaded media metadata and actual file content.
- Editing documents and commands.
- Persisted values crossing module boundaries.

Validation errors must be actionable and must not disclose sensitive internals.

## Errors

Use stable machine-readable categories where applicable:

`VALIDATION`, `AUTHENTICATION`, `AUTHORIZATION`, `NOT_FOUND`, `CONFLICT`, `POLICY_BLOCKED`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `STORAGE_FAILURE`, `PROCESSING_FAILURE`, `RESOURCE_EXHAUSTED`, `INTERNAL`.

Expected errors should carry a stable code, safe message, retryable classification, and correlation context. Translate provider-specific errors at adapter boundaries. Never expose stack traces, credentials, signed URLs, or internal filesystem paths to users.

## Persistence and transactions

- Keep transaction boundaries visible in application workflows.
- Enforce uniqueness, foreign keys, ownership, and lifecycle invariants in persistence where appropriate.
- Use idempotency keys for externally retried expensive operations.
- Use an outbox or equivalent when a committed DB transition must reliably dispatch a job/event.
- Use expand-and-contract schema migrations; avoid destructive changes without backup, rollout, and rollback plans.
- Avoid returning raw ORM records as public API responses.

## Workers and queues

Every worker contract must define payload schema, idempotency key, concurrency/resource class, timeout, retry/backoff, cancellation, progress, error classification, artifact commit behavior, and cleanup.
- Assume at-least-once delivery and make side effects safe to retry.
- Do not delete an object when database reference state cannot be verified.
- Use an isolated temporary directory per attempt.
- Clean temporary workspaces in `finally`; log cleanup failures without masking the primary error.
- Persist durable state/artifacts outside Redis.
- Do not report completion before output persistence and validation succeed.
- Support graceful shutdown and stale-work reconciliation.

## External providers

Use adapters around provider SDKs. Centralize timeouts, quota/cost accounting, retry classification, jitter, and observability. Validate provider responses and record provider/model/version provenance. Never fabricate missing provider data or claim a fallback produced equivalent evidence when it did not.

## Media and command execution

- Treat media, filenames, metadata, transcripts, and model output as untrusted.
- Validate actual media content, not only extension/MIME.
- Keep storage private and issue short-lived authorized download URLs.
- Use process argument arrays (e.g. `execFile`) rather than interpolated shell commands.
- Bound CPU, memory, disk, duration, and concurrency.
- Validate output integrity before marking an artifact complete.

## Security and privacy

- Enforce ownership and tenant authorization server-side for every operation and nested resource.
- Encrypt secrets/tokens at rest and support rotation/revocation.
- Redact secrets and personal data from logs.
- Protect OAuth callbacks, webhooks, redirects, and upload endpoints.
- Defend against SSRF, command injection, SQL injection, XSS, CSRF, IDOR, malicious media, and prompt injection.
- Do not bypass DRM, access controls, or platform restrictions.
- Keep original media and generated artifacts private by default.

## Logging and observability

Use structured logs with correlation IDs and relevant run/stage/job identifiers. Capture latency, retries, queue depth, worker saturation, provider failures, storage failures, rendering duration, and cost/usage. Do not log raw tokens, credentials, private media, transcript contents by default, or unredacted signed URLs.

## Comments and documentation

Comments explain non-obvious rationale, constraints, security decisions, algorithm choices, and compatibility workarounds. Do not ban comments categorically; avoid comments that merely restate code. Update relevant docs, API contracts, runbooks, and readiness records with behavior changes.

## Patterns: use deliberately

- Repository and Use Case for persistence/workflow boundaries.
- Adapter and Strategy for external providers and interchangeable algorithms.
- State Machine for lifecycle transitions.
- Transactional Outbox for durable dispatch.
- Idempotency for retries and duplicate requests.
- Retry with bounded exponential backoff/jitter for transient failures.
- Circuit Breaker for failing external dependencies where useful.
- Specification for reusable business predicates.
- Functional Core for deterministic scoring/transformations.
- Events/Observer for decoupled progress and notifications.

Do not force patterns where a simple function or direct dependency is clearer.

## Testing

- Unit-test deterministic domain logic and invariants.
- Integration-test real database/queue/storage adapters using controlled infrastructure.
- E2E-test API and browser user journeys.
- Add fault-injection tests for partial commits, duplicate delivery, timeouts, cancellation, restarts, and unavailable dependencies.
- Avoid tests that only assert mock calls when observable outcomes can be asserted.
- Keep fixtures representative and deterministic.
- Live provider tests must be explicit staging tests, never silently required by ordinary CI.

## Review and delivery

A PR must describe user/business impact, design, migrations, security implications, tests run, and known limitations. Review the complete diff. Required CI and security gates must pass before merge. Update readiness status only with evidence. Never claim production verification based solely on compilation or mocked tests.
