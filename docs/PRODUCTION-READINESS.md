# SpikeClip Production Readiness

**Release rule:** Any unchecked mandatory item in `docs/GO-LIVE-CHECKLIST.md` is NO-GO. This document supplements that checklist; it does not override it.

## 1. Release gates

### Product and business correctness
- [ ] Every advertised workflow has a real implementation.
- [ ] No placeholder, fabricated analytics, or synthetic success state is exposed as real.
- [ ] YouTube metadata, creator analytics, and media acquisition are clearly separated.
- [ ] Only authorized original media or an explicitly approved source enters processing.
- [ ] Pipeline states and export completion reflect durable reality.

### Security
- [ ] Authentication and session lifecycle verified.
- [ ] Resource ownership and tenant isolation verified across API and workers.
- [ ] OAuth callback/state/redirect protections verified.
- [ ] Credentials encrypted, rotated, redacted, revocable, and deletable.
- [ ] Upload, SSRF, injection, signed URL, rate-limit, and webhook controls reviewed.
- [ ] No unresolved critical/high security findings without documented approved exception.

### Reliability
- [ ] Critical worker retries are idempotent.
- [ ] Duplicate jobs and lost acknowledgements are safe.
- [ ] DB/queue/storage partial failures are reconciled.
- [ ] Cancellation and graceful shutdown are tested.
- [ ] Stale work and orphan artifacts are reconciled.
- [ ] Resource limits prevent unbounded FFmpeg/media workloads.

### Data and infrastructure
- [ ] Database migrations are backward-compatible and tested.
- [ ] Backup and restore have been exercised in the target environment.
- [ ] Redis configuration meets BullMQ durability requirements, including noeviction.
- [ ] Object storage is private, durable, monitored, and recoverable.
- [ ] Disk, CPU, memory, connection, and queue capacity are monitored.
- [ ] Retention and deletion behavior is verified.

### User experience
- [ ] Upload, validation, processing, review, editing, render, and export journeys work.
- [ ] Errors are actionable and do not misrepresent state.
- [ ] Progress is based on real stage/job signals.
- [ ] Retry, cancellation, reconnection, and refresh recovery work.
- [ ] Arabic RTL, English, and mixed-script captions are verified on rendered output.

### Delivery and operations
- [ ] Required CI and security checks pass on the exact release SHA.
- [ ] Docker images build and connectivity checks pass.
- [ ] Deployment health gate passes.
- [ ] Rollback has been demonstrated.
- [ ] Logs, metrics, alerts, dashboards, and runbooks are available.
- [ ] Incident response and ownership are defined.

## 2. Required operational evidence

| Evidence | Required record |
|---|---|
| Release commit | Exact SHA and CI run URLs |
| Database migration | Migration result and backup reference |
| Backup/restore | Date, environment, verification result |
| Deployment | Target, image/artifact digest, health result |
| Rollback | Trigger, restored version, post-rollback health |
| OAuth | Staging account/channel test result without secrets |
| YouTube Analytics | Eligible channel/report test result and provenance |
| Media processing | Rights-cleared source identifier and output validation |
| Export | Artifact integrity, authorization, and download test |
| Security | Scan result and accepted exceptions |
| Observability | Dashboard/alert checks and on-call route |

## 3. External verification limitations

Ordinary CI can verify code against test services and fixtures. It cannot prove live Google consent/scopes, real creator analytics eligibility, production storage durability, actual VPS deployment, production secrets, provider billing, or a real authorized-media export. Keep those items `BLOCKED` until the appropriate staging exercise is completed.

## 4. Go/no-go

Release is NO-GO if any mandatory checklist item is incomplete, a critical user journey is broken, authorization is unverified, unauthorized media can be processed, billing can double-charge, critical jobs cannot recover, backups cannot be restored, or required CI/security checks fail.
