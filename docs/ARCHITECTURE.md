# Technical Architecture

## 1. Architectural direction

Use a modular monolith plus independently scalable workers as the initial architecture. Do not split into microservices prematurely.

The documented repository baseline is Next.js 16 / React 19, NestJS 11, PostgreSQL 18, Prisma, Redis 8, BullMQ, MinIO, Nginx, OpenReel, WebCodecs/WebGPU and FFmpeg fallback. Audit actual implementation before adopting exact versions or module boundaries.

## 2. Context diagram

```mermaid
flowchart LR
  U[Creator / Agency User] --> WEB[Next.js Web App]
  WEB --> AUTH[Better Auth]
  WEB --> API[NestJS API]
  API --> DB[(PostgreSQL)]
  API --> REDIS[(Redis / BullMQ)]
  API --> OBJ[(Private MinIO)]
  REDIS --> W[Worker Pools]
  W --> AI[ASR / LLM / Vision Providers]
  W --> MEDIA[FFmpeg / Media Tools]
  W --> OBJ
  W --> DB
  W --> RET[Authorized Source Providers]
```

## 3. Target backend modules

- `identity` — Better Auth integration boundary, current user/session context.
- `authorization` — roles, permissions, ownership and tenant scope.
- `organizations` — organizations, members and invitations.
- `projects` — project lifecycle and settings.
- `sources` — source URLs, metadata and rights assertions.
- `media-assets` — storage metadata, checksums and provenance.
- `pipeline` — orchestration and run state.
- `stage-executions` — execution lifecycle and retry policy.
- `content-understanding` — transcript, speakers, scenes, topics.
- `moment-discovery` — candidate strategies and evidence.
- `moment-ranking` — scoring, dedupe and objective profiles.
- `clips` — optimized segments and clip lifecycle.
- `composition` — crop tracks and layout plans.
- `captions` — caption tracks and style profiles.
- `editing` — EDL, edit commands and versioning.
- `rendering` — renderer adapters and render jobs.
- `quality` — validation checks and reports.
- `exports` — packaging and signed downloads.
- `brand-kits` — P1 brand assets and styles.
- `usage` — resource/cost accounting.
- `audit` — security-sensitive activity records.

Use domain boundaries and dependency direction; exact module names should be reconciled with existing source.

## 4. Worker pools

Separate worker concurrency by resource profile:
- Acquisition workers: network and storage bound.
- Preparation workers: CPU and disk bound.
- AI orchestration workers: provider quota and network bound.
- Vision workers: GPU/CPU bound depending provider.
- Render workers: CPU/GPU/disk bound.
- Packaging workers: disk and storage bound.

A single BullMQ queue may be used initially, but queue names and concurrency must be separated by workload class. Avoid allowing a long FFmpeg render to starve lightweight metadata or caption jobs.

**Implemented (B8):** every queue and worker belongs to exactly one workload
class (`apps/api/src/infrastructure/workers/worker-classes.ts`, invariant
unit-tested):

| Class | Resource profile | Queues | Workers | Concurrency env |
|---|---|---|---|---|
| `network` | acquisition / AI orchestration | `source`, `analysis`, `content-understanding`, `pipeline` | source, heatmap, content-understanding, pipeline | `SOURCE_WORKER_CONCURRENCY`, `HEATMAP_WORKER_CONCURRENCY`, `CONTENT_WORKER_CONCURRENCY`, `PIPELINE_WORKER_CONCURRENCY` |
| `compute` | preparation (CPU/disk) | `export`, `scene-generation` | clip, scene-generation | `CLIP_WORKER_CONCURRENCY`, `SCENE_WORKER_CONCURRENCY` |
| `render` | render lane (OD-4 concurrency fixed at 1) | `render` | render | fixed at 1; cross-replica bound is the DB slot |
| `package` | packaging (disk/storage) | `export-package`, `project-export`, `retention` | export-package, project-export, retention | `PROJECT_EXPORT_WORKER_CONCURRENCY` (export-package and retention fixed at 1) |

`WORKER_CLASSES` selects which classes a process runs:

- unset/empty → all classes (current single-process behavior, unchanged on upgrade);
- `WORKER_CLASSES=render` → a dedicated render container that never constructs ASR, acquisition or packaging workers — real process isolation, so FFmpeg work cannot starve lightweight jobs on the same box;
- `WORKER_CLASSES=network,compute,package` → the complementary light/medium pool;
- `WORKER_CLASSES=none` → API-only process (no workers, no reconnect loop).

An unknown token throws at startup (a typo can never silently disable
workers). Class selection is process-lifetime state; graceful shutdown and
the Redis reconnect loop already only close/start what this process owns.

## 5. Data and storage

PostgreSQL:
- users/auth tables (Better Auth schema).
- organizations/members/invitations.
- projects and source records.
- pipeline runs and stage executions.
- artifacts and provenance.
- content map records.
- candidate moments and scores.
- clips and EDL versions.
- render jobs and QA reports.
- export packages and audit events.
- retention records: per-deleted-project object-key snapshots written in the
  project-delete transaction, consumed by the daily `retention` sweep.

MinIO:
- original acquired media.
- audio derivatives.
- proxies and thumbnails.
- rendered outputs.
- brand assets.
- export archives.
- purged on schedule: the daily `retention` worker deletes source media and
  proxies `RETENTION_SOURCE_DAYS` (default 30) after project deletion and
  renders + export packages after `RETENTION_RENDER_DAYS` (default 90);
  the sweep is idempotent (per-bucket purge timestamps) and fail-soft per
  record (`attempts`/`lastError` on the snapshot row).

Redis:
- BullMQ queues and job coordination.
- ephemeral progress/cache only.
- Never use Redis as the only source of truth for pipeline state.

## 6. Application data flow

```mermaid
sequenceDiagram
  actor User
  participant Web as Next.js
  participant API as NestJS
  participant DB as PostgreSQL
  participant Q as BullMQ/Redis
  participant Worker
  participant Store as MinIO

  User->>Web: Create project
  Web->>API: POST /projects
  API->>DB: Persist project + rights assertion
  API-->>Web: Project ID
  User->>Web: Start pipeline
  Web->>API: POST /projects/:id/pipeline-runs
  API->>DB: Persist run + stage plan
  API->>Q: Enqueue first stage
  API-->>Web: Run ID
  Q->>Worker: Execute stage
  Worker->>Store: Read/write media artifact
  Worker->>DB: Persist artifact + execution status
  Worker->>Q: Enqueue eligible next stage
  Web->>API: GET run status / subscribe to events
  API-->>Web: Stage progress and artifact links
```

## 7. API principles

- Versioned REST API initially.
- OpenAPI generated from NestJS DTOs.
- DTO validation at boundaries.
- Pagination for list endpoints.
- Idempotency key for project-run creation and expensive operations.
- Cursor pagination for event history if needed.
- Consistent error envelope with machine-readable code.
- Never return internal storage keys to unauthorized clients.
- Download URLs issued only after authorization.
- API returns job/run IDs; long processing never blocks the request.

Suggested resource groups:
- `/api/v1/me`
- `/api/v1/organizations`
- `/api/v1/projects`
- `/api/v1/sources`
- `/api/v1/pipeline-runs`
- `/api/v1/moments`
- `/api/v1/clips`
- `/api/v1/edits`
- `/api/v1/renders`
- `/api/v1/exports`
- `/api/v1/brand-kits`
- `/api/metrics` (Prometheus exposition — C5; bearer `METRICS_TOKEN`
  required when configured and fail-closed 403 in production, see
  `docs/RUNBOOK.md` §3)

## 8. Realtime progress

Use Server-Sent Events initially unless existing architecture has a reliable WebSocket solution. Polling remains a fallback. Progress event includes:
- runId
- stageExecutionId
- stage
- state
- progress percentage if meaningful
- safe user-facing message
- updatedAt

Do not invent precise percentage when the underlying operation cannot measure it. Use indeterminate progress.

## 9. Provider abstractions

Create ports/interfaces for:
- `MediaSourceProvider`
- `TranscriptionProvider`
- `DiarizationProvider`
- `VisionAnalysisProvider`
- `LanguageModelProvider`
- `EmbeddingProvider`
- `RetentionSignalProvider`
- `ObjectStorageProvider`
- `RendererProvider`
- `EmailProvider` — **implemented (C2)**: `apps/api/src/infrastructure/email/`
  (Resend in production, log transport in dev/test; zod-validated provider
  response, API key never surfaced in errors).

Store provider and model identifiers on artifacts/executions. Provider adapters must validate and normalize output into internal contracts.

## 10. Security boundaries

- Browser never accesses PostgreSQL, Redis or MinIO directly.
- API and worker services have least-privilege credentials.
- Workers process untrusted media in constrained environments.
- FFmpeg arguments are constructed from validated typed fields, never concatenated from user/LLM strings.
- Egress restrictions and URL allowlists protect source acquisition.
- Uploads are bounded twice: a platform-wide 2 GiB ceiling checked from
  `Content-Length` before any body parsing (`uploadCapMiddleware`), and a
  per-endpoint multer `fileSize` limit on every multipart route. Sources are
  capped at 3 hours at validation and again before acquisition (PRD §16).
- Object storage is private.
- Signed links are short-lived.
- Tenant scope is enforced in repository/service queries.
