# Repository Baseline & Evolution Strategy

## 1. Purpose

SpikeClip is an existing repository. This specification evolves it; it does not authorize a blind rewrite. The implementation agent must inspect the current branch, workspaces, package manifests, migrations, modules, tests, deployment files, and existing design before proposing code changes.

## 2. Publicly documented baseline

The repository README currently documents:

- Next.js 16 and React 19 frontend.
- NestJS 11 backend.
- PostgreSQL 18 and Prisma.
- Redis 8 and BullMQ.
- MinIO object storage.
- Nginx reverse proxy.
- Docker and deployment configuration.
- Existing heatmap extraction and spike-merging algorithm.
- Existing ranked scene discovery and review workflow.
- Clip Studio based on an OpenReel architecture.
- Non-destructive multi-track timeline and typed editing commands as the intended editor direction.
- Browser-side WebCodecs/WebGPU rendering with server-side FFmpeg fallback for heavier transcodes.
- HMAC-signed download URLs and private object storage.
- Existing Google OAuth/session implementation and Stripe tiers described in the README.

These are README-level claims. Verify each against code and tests. In particular, do not assume that planned OpenReel integration or browser rendering is complete.

## 3. Product evolution

### Current documented proposition

Find high-replay moments using YouTube heatmap data and turn them into vertical clips.

### New proposition

Turn authorized long-form videos into multiple contextually complete, professionally composed, bilingual short-form videos using a multi-signal content intelligence engine and a deterministic production pipeline.

### Preserve

- Heatmap-based replay analysis as a valuable discovery signal when legitimately available.
- Existing spike merging algorithm unless benchmark results justify replacement.
- Existing clip studio/editor work where technically sound.
- Existing typed editing actions and non-destructive timeline direction.
- Private object storage and signed downloads.
- Existing queueing and modular backend boundaries where they meet the new requirements.

### Extend

- Discovery beyond heatmap-only candidates.
- Content understanding: ASR, word timestamps, diarization, scene understanding, OCR, genre/topic/narrative analysis.
- Candidate scoring and deduplication.
- Context-aware clip boundary optimization.
- Composition profiles for speakers, tutorials, screen recordings, gaming and other video genres.
- Arabic/English captions, including RTL and code-switching.
- Automated QA and recoverable orchestration.
- Better Auth-based authentication.
- Multi-user organizations and project ownership for agencies.
- Export packages and provenance.

### Avoid

- Replacing the entire repository before a baseline audit.
- Treating heatmap replay as a universal quality score.
- Making every feature depend on an LLM.
- Coupling the domain model to one AI provider.
- Re-running the full pipeline after a caption-only or crop-only edit.
- Storing source videos in public buckets.
- Adding direct social publishing to P0.
- Assuming public YouTube accessibility grants download or derivative-work rights.

## 4. Mandatory initial repository audit

Before implementation, produce `docs/audit/REPOSITORY-AUDIT.md` with:

1. Workspace and package map.
2. Frontend routes and component architecture.
3. NestJS modules, providers, controllers and workers.
4. Prisma schema and migration history.
5. Existing authentication flow and data model.
6. Existing heatmap extraction and spike detection implementation.
7. Existing OpenReel integration status.
8. Existing EDL/editor model and migration/legacy compatibility.
9. Existing FFmpeg/WebCodecs paths.
10. Existing queue names, retry policy and job idempotency.
11. Existing MinIO buckets, object key strategy, signed URL implementation.
12. Test coverage, CI and deployment topology.
13. Technical debt and security findings.
14. A preserve/extend/refactor/replace decision for every relevant subsystem.

No implementation task may be marked ready until the audit identifies the relevant existing code and migration impact.

## 5. Migration principle

Prefer an incremental strangler approach:
- Keep stable interfaces and existing user data.
- Introduce new domain artifacts beside legacy records.
- Add adapters around legacy scene/clip structures.
- Migrate data explicitly and reversibly.
- Remove legacy paths only after parity tests, usage migration, and rollback planning.
