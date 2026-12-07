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

MinIO:
- original acquired media.
- audio derivatives.
- proxies and thumbnails.
- rendered outputs.
- brand assets.
- export archives.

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
- `EmailProvider`

Store provider and model identifiers on artifacts/executions. Provider adapters must validate and normalize output into internal contracts.

## 10. Security boundaries

- Browser never accesses PostgreSQL, Redis or MinIO directly.
- API and worker services have least-privilege credentials.
- Workers process untrusted media in constrained environments.
- FFmpeg arguments are constructed from validated typed fields, never concatenated from user/LLM strings.
- Egress restrictions and URL allowlists protect source acquisition.
- Object storage is private.
- Signed links are short-lived.
- Tenant scope is enforced in repository/service queries.
