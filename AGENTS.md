# SpikeClip Project Instructions

## Sources of truth
- docs/PRD.md defines product scope and confirmed decisions.
- docs/REPOSITORY-BASELINE.md records the verified repository baseline.
- docs/MASTER-ENGINEERING-ROADMAP.md is the cross-programme implementation and acceptance register.
- docs/BACKEND-READINESS-MATRIX.md records implementation/test/verification status and evidence.
- docs/ENGINEERING-STANDARDS.md defines architecture, coding, security, worker, and testing standards.
- docs/PRODUCTION-READINESS.md and docs/GO-LIVE-CHECKLIST.md define release gates.
- docs/PIPELINE-SPECIFICATION.md defines pipeline contracts.
- Read relevant architecture, domain, security, AI, video, and UI specifications before changing those areas.
- Existing source code, tests, and migrations are authoritative for current behavior. Reconcile docs against verified code; never assume a planned capability is implemented.

## Non-negotiable product rules
- Use official YouTube APIs for supported metadata and authorized creator analytics. They do not provide a general-purpose video-stream download endpoint.
- Do not introduce yt-dlp as a core dependency. Process authorized original uploads or explicitly approved acquisition sources only.
- Never fabricate metadata, retention/heatmap values, analytics, progress, or successful completion.
- Never process incomplete, inaccessible, or unauthorized media.
- Keep source media and generated assets private; enforce resource and tenant authorization server-side.
- Never run long media processing inside HTTP request handlers.
- Never build shell commands from untrusted values or model output.
- Treat media, transcripts, provider responses, and AI output as untrusted data; validate them at runtime.
- Persist durable state/artifacts outside Redis.
- Every worker must define idempotency, retry, timeout, cancellation, progress, failure handling, cleanup, and recovery.
- Arabic RTL, English, and code-switching are first-class caption requirements.
- Keep providers configurable and record model/provider provenance.

## Architecture and code
- Follow Clean Architecture dependency direction: Presentation → Application → Domain; Infrastructure implements inner-layer ports.
- Keep controllers thin and domain rules framework-independent.
- Use strict TypeScript; do not introduce any.
- Prefer explicit contracts, focused modules, and composition.
- Use patterns only where they reduce coupling or improve correctness/testability.
- Comments explain non-obvious rationale; do not ban useful comments.
- Follow docs/ENGINEERING-STANDARDS.md.

## Workflow
1. Audit before refactoring; do not rewrite working subsystems without evidence.
2. Identify affected modules, current behavior, risks, and acceptance criteria.
3. Update the relevant spec/roadmap/readiness record.
4. Implement a cohesive vertical slice.
5. Add unit, integration, E2E, and fault-injection tests as appropriate.
6. Inspect workspace scripts before running commands; do not invent package scripts.
7. Run focused checks, then broader required checks.
8. Review the complete diff for security, data loss, regressions, and accidental scope.
9. Update documentation and status with actual evidence.
10. Open a focused PR; do not merge until required checks pass.
11. Verify the merged main SHA and deployment where available.

## Definition of done
A change is not complete until affected lint/typecheck/tests pass, authorization is tested, relevant failure paths are covered, contracts/docs are updated, and known external verification blockers are honestly recorded. A successful build or mocked test is not proof of production readiness.
