# S-B — Pipeline Orchestration, source-asset chain, settings, discovery fix, boundary optimization

**Status:** ✅ Implemented and verified (2026-12-19). Unblocks PRD Journeys A/B end-to-end
on the backend and gives the frontend a real pipeline API (S-C depends on this).
Verification: api unit 57 suites / 526 tests, shared 26 suites, web 27 suites / 160 tests,
e2e 14 suites / 140 tests (new `pipeline-run` suite), Playwright 8/8, lint + build +
repo-map + depcruise (0 errors, warnings unchanged at 144) all green.

## Scope (the 5 backend release blockers B1–B5)

| ID  | Blocker                                     | Delivered here                                                                                                                                                                              |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | No pipeline orchestration                   | `PipelineRun` + `StageExecution` models, `pipeline` queue, `PipelineOrchestrator` service, run lifecycle API (create/status/cancel), worker-to-worker stage chaining, idempotency, recovery |
| B2  | No production settings                      | `Project.settingsJson` (typed, zod-validated) + settings snapshot on the run + create/update API                                                                                            |
| B3  | Broken chain: no `MediaAsset kind:"source"` | Preparation stage materializes the rights-confirmed original already uploaded to private storage and creates `MediaAsset kind:"source"` (+ checksum, probeJson); URL-only downloading is disabled         |
| B4  | Discovery split-brain (dead code)           | `scene-generation.worker.ts` delegates to `SceneGenerationService` (persists semantic candidates); duplicate logic removed; source-scoped idempotency                                       |
| B5  | Boundary optimization (Stage 07) missing    | `boundary-optimization` stage: sentence snap, silence trim, duration profile, coherence rejection, original-vs-optimized boundaries persisted                                               |

Non-goals (tracked separately in the master gap list): media-prep thumbnails/proxy (S-D),
ranking persistence (S-D), QA M5 (S-D), composition keyframes (S-D). This slice makes the
13-stage contract _real and recoverable_ for the stages that exist; it does not invent
vision/audio/diarization signals.

## Stage graph (v1 — only stages with real implementations are chained)

```
acquisition → preparation-probe → content-understanding(transcribe)
  → scene-generation(discovery+ranking)
  → boundary-optimization
  → [per selected scene] clip-create
```

Composition (08), caption (09), EDL (10), render (11), QA (12), export (13) already exist as
independent, manually-triggered, recoverable stages. The orchestrator chains the
_preparation_ half (B3–B5) automatically; render/export remain explicit user actions so the
user keeps control (PRD principle 5). A `run.stagePlan` records the intended full 13-stage
order for UI display even when a stage is "manual"/"deferred".

## Data model (additive migration)

### `PipelineRun`

```
id              String   @id @default(uuid())
projectId       String
mode            String                 // "automatic" | "assisted"
settingsJson    Json                   // ProjectSettings snapshot (frozen at run time)
status          String   @default("pending")
                 // pending → running → completed | failed | cancelled
currentStage    String?
idempotencyKey  String?                // unique per (projectId, idempotencyKey)
startedAt       DateTime?
completedAt     DateTime?
errorMessage    String?
createdAt       DateTime  @default(now())
updatedAt       DateTime  @updatedAt
project         Project    @relation(fields: [projectId], references: [id], onDelete: Cascade)
stageExecutions StageExecution[]
@@unique([projectId, idempotencyKey])  // idempotent create-run
@@index([projectId, status])
```

### `StageExecution`

```
id             String  @id @default(uuid())
runId          String
stage          String  // value of PipelineStage
order          Int
status         String  @default("pending")
               // pending → running → completed | failed | skipped | cancelled
attempt        Int     @default(0)
startedAt      DateTime?
completedAt    DateTime?
errorMessage   String?
artifactJson   Json?    // stage output summary (provider/model/version, counts)
createdAt      DateTime @default(now())
updatedAt      DateTime @updatedAt
run            PipelineRun @relation(fields: [runId], references: [id], onDelete: Cascade)
@@unique([runId, stage])
@@index([runId, status])
```

### `Project` adds

```
settingsJson   Json?   // ProjectSettings (mutable default; snapshot onto each run)
```

## Shared contracts (packages/shared)

- `PipelineStage` const map + union type: `acquisition`, `preparation`, `content-understanding`,
  `scene-generation`, `boundary-optimization`, `composition`, `caption-generation`,
  `edl-assembly`, `render`, `quality-assurance`, `export` (kebab-case, matching the persisted
  `StageExecution.stage` values). Ordering + `AUTO_STAGES` so run status can display the full
  13-stage rail with `manual`/`deferred` markers for the stages this slice does not auto-chain.
- `ProjectSettings` zod schema `ProjectSettingsSchema` + `DefaultProjectSettings`:
  `mode("automatic"|"assisted")`, `language("auto"|"ar"|"en")`, `clipCount(int 1..20, def 5)`,
  `durationProfile("15-30"|"30-45"|"45-60"|"60-90"|"flexible", def "30-60")`,
  `objective("general"|"educational"|"entertainment"|"storytelling"|"engagement"|"promotional", def "general")`,
  `outputProfile("vertical-916"|"source", def "vertical-916")`,
  `minQuality(float 0..1, def 0.5)`, `includeHeatmap(boolean, def true)`.
- `DurationProfileRange` map: profile → `{minSec,maxSec}` used by boundary optimization.

## Orchestrator (apps/api/src/application/services/pipeline-orchestrator)

- `start({projectId, userId, idempotencyKey?, settings?})`:
  - authorizes the project (owner/member) before any work — 404 for cross-tenant;
  - validates `ProjectSettings` (zod) and snapshots it onto the run;
  - idempotency: an existing run with the same `idempotencyKey` is returned, not duplicated;
  - plans `StageExecution` rows for the auto-chained stages;
  - enqueues the first stage job on the `pipeline` queue; returns the run.
- `onStageCompleted(runId, stage)`: marks the stage completed, advances `run.currentStage`,
  marks the run `completed` when the last auto-stage is done.
- `onStageFailed(runId, stage, err)`: bounded retry with exponential backoff + **full jitter**
  (max 3 attempts; BullMQ custom `backoffStrategy`, 2 s base, 30 s cap), then marks stage +
  run `failed` with a sanitized message (paths + credential-shaped fragments stripped,
  200-char cap). `PermanentStageError` skips the retry budget via `UnrecoverableError`.
- `cancel(runId)`: cooperative — sets run + pending stages `cancelled`; workers check the
  run status at stage entry and skip if cancelled.
- **Recovery (AC-15):** on process restart, a run stuck in `running` with a stage in
  `running`/`pending` is resumed from the last `completed` stage (idempotent stage entry:
  a stage whose artifacts already exist short-circuits and returns).

## Worker wiring

- **B3 — acquisition → `MediaAsset kind:"source"`**: the `acquisition` stage validates rights and the uploaded object; the following
  preparation stage materializes that object and creates
  `MediaAsset { kind:"source", projectId, bucket, storageKey, sha256, bytes, contentType,
probeJson }`. No worker downloads a YouTube watch URL. `probeJson` matches the v1
  `ProbeSummary` shape (`durationMs,width,height,fps,hasAudio,rotation,sampleAspectRatio,pixelFormat,audioSampleRate,audioChannels`).
  Idempotent: an existing source asset is reused without downloading external media.
- **B4 — discovery delegation**: `createSceneGenerationWorker(prisma, deps)` calls
  `SceneGenerationService.generateScenes(projectId, sourceId)` (which already runs heatmap +
  fallback + semantic, persists `ProjectScene`, and consolidates ≥60% overlaps). The worker
  only owns BullMQ plumbing, progress publishing, and error redaction. `SemanticMomentsService`
  and the repositories are injected via a small worker-level DI so the service is used as-is.
  Stage idempotency: if the source is already `completed` with scenes, short-circuit.
- **B5 — boundary optimization**: a `boundary-optimization` stage after discovery, per scene:
  - sentence-snap: snap `startTime`/`endTime` to the nearest transcript segment boundary
    within ±2.5 s (uses the latest `ContentMap` for the source);
  - silence-trim: optional, only when safe (keep at least `minSec` of content);
  - duration profile: clamp to the profile range, preferring to shorten from the less-relevant
    tail; if it cannot reach `minSec` of coherent content, mark the scene `rejected` with an
    `errorMessage` explaining why (coherence rejection);
  - persist original + optimized: `analysisJson.optimized = {startTime,endTime,duration,
reason}` and update the scene's `startTime/endTime/duration` when the result is accepted.

## Run API (presentation/projects/pipeline-run.controller.ts)

- `POST /projects/:projectId/pipeline-runs` — body `{ sourceId, idempotencyKey?, settings? }` →
  **201** run (budget-gated 402 before persist; 403 without a rights assertion).
- `GET  /projects/:projectId/pipeline-runs` — list (most recent first).
- `GET  /projects/:projectId/pipeline-runs/:runId` — run + stage executions (status rail).
- `POST /projects/:projectId/pipeline-runs/:runId/cancel` — cancel (200; idempotent no-op
  when already terminal).

Authorization: every route resolves the project and returns **404** for cross-tenant (matches
the v1/organization pattern, not 403). Mutations (start/cancel) require the project-edit
capability (**403** for read-only members); reads require view access.

Deterministic `jobId = ${runId}-${stage}` (BullMQ 5 rejects `:` in custom ids — reserved
for repeatable-job keys), so a redelivered start/advance never stacks a second job.

## Queue / worker class

New `pipeline` queue. Class: `network` (it only coordinates + enqueues; heavy media work is
done by the existing per-stage workers/services). `WORKER_CLASSES` unchanged shape; `pipeline`
joins `WORKER_CLASS_PROFILES.network.queues/workers`. Unknown-class guard untouched.

## Tests

- **shared**: `ProjectSettingsSchema` (valid/invalid/bounds), `STAGE_ORDER` invariants,
  `DurationProfileRange` map.
- **orchestrator**: idempotent create (same key → same run), cross-tenant 404, stage chaining
  advances `currentStage`, bounded retry → `failed`, cancellation is cooperative, recovery
  resumes from last completed stage, settings snapshot is frozen onto the run.
- **acquisition→MediaAsset**: rejects URL-only/missing media; preparation adopts the uploaded
  object and persists `MediaAsset kind:"source"` with probeJson and checksum, idempotently.
- **discovery delegation**: worker calls `SceneGenerationService`; semantic candidates are
  persisted (`ProjectScene.analysisJson.discovery == "semantic"`); source-scoped idempotency.
- **boundary optimization**: sentence snap moves to transcript boundary; clamps to profile
  range; rejects incoherent scenes with a reason and does not modify them; original kept in
  `analysisJson.optimized`.
- **run API e2e**: create → 201 with the full stage rail, status detail, idempotent repeat,
  cancel (terminal no-op on second call); 401 unauthenticated, 404 cross-tenant (project and
  run ids), 403 without rights assertion, 400 on invalid/unknown body fields.

## Docs updated

- `PIPELINE-SPECIFICATION.md` stage implementation notes (01, 02, 05, 07) reflect the real code.
- `ARCHITECTURE.md` §4 worker table gets the `pipeline` queue row.
- This spec carries acceptance criteria.

## Out of scope (do NOT do here)

- Thumbnails/proxy/shot boundaries (media prep) — S-D.
- Ranking persistence + extra dimensions — S-D.
- QA M5 checks — S-D.
- Composition keyframes / advanced reframing — S-D.
- Any frontend (S-C).
