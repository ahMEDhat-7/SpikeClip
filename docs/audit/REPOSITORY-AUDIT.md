# Historical Repository Audit — SpikeClip

**Original audit baseline:** `develop` @ `454a3f0` (Tier A + Tier B)
**Status:** Historical snapshot; not a current audit of `main`.
**Method at the time:** direct source inspection, with source paths recorded in each section.

> **Current-state warning:** This document records the repository at its original audit commit. The repository has since moved to a main-centered workflow and gained additional migrations, modules, workers, tests, and CI/CD changes. Do not use the inventories or findings below as proof of current behavior. For current implementation status, use `docs/BACKEND-READINESS-MATRIX.md`; for the required current audit and acceptance work, use `docs/MASTER-ENGINEERING-ROADMAP.md`. Refresh this audit against an exact `main` SHA before treating it as a current architecture or release gate.

---

## 1. Workspace and package map

pnpm workspace (`pnpm-workspace.yaml`): `apps/*`, `packages/*`.

| Package             | Path              | Role                                                                                                                   |
| ------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `@spikeclip/api`    | `apps/api`        | NestJS 11 backend, Prisma 6 + PostgreSQL 18, BullMQ/Redis 8, MinIO, workers                                            |
| `@spikeclip/web`    | `apps/web`        | Next.js 16 (App Router) + React 19 frontend                                                                            |
| `@spikeclip/shared` | `packages/shared` | Domain constants, algorithm (spike merge), edit-document model, captions generator, studio/timeline types, usage types |

Root scripts (real, verified in `package.json`): `dev`, `build`, `lint`, `test`,
`test:e2e` (API integration), `test:ui` (Playwright), `prisma:migrate|seed|studio`,
`repo-map`. No invented scripts.

Runtime topology: `docker-compose` services — PostgreSQL **15432**, Redis
**16379**, MinIO **9000/9001**, Nginx reverse proxy (README-level, compose files
in repo root).

## 2. Frontend routes and component architecture

App Router pages (`apps/web/src/app`):

- Marketing: `/about`, `/features`, `/pricing`, `/privacy`, `/terms`
- Auth: `/login`, `/invite/[token]`
- Application: `/profile`, `/projects`, `/projects/[projectId]`,
  `/projects/[projectId]/editor`, `/projects/[projectId]/studio`,
  `/organizations`, `/organizations/[id]`

Layering (dependency direction enforced warn-only by depcruise):

```
app routes → presentation/components + application/hooks → infrastructure/api clients
                                                          → domain/ports (interfaces)
```

- **Ports:** `domain/ports/project-api.port.ts` (`ProjectWithDetails`, `GeneratedClip`, …)
- **Clients:** `infrastructure/api/*` — incl. the B7 `edit-api.client.ts`
- **Hooks:** `application/hooks/use-projects.ts` etc.
- **Editor components:** `presentation/components/editor/` — `CaptionCueTable`,
  `CropControls`, `SegmentControls` (pure, props-driven)
- **UI kit:** `components/ui/*` (shadcn-style primitives)

State: React hooks + fetch clients; no global store. Sessions via HTTP-only
cookie (`lib/session-cookie.ts` pins `better-auth.session_token`).

## 3. NestJS modules, providers, controllers and workers

Controllers (19): `health`, `me` (auth), `clips`, `exports`, `jobs`, `music`,
`organizations` + `invitations`, `payments`, `projects` (`project`, `source`,
`scene`, `clip`, `content-map`), `usage`, `studio`, `v1` (`v1-clips`,
`v1-files`), `youtube`.

Application services (`src/application/services/`): `access`, `audit`,
`export-package`, authorized source-media upload and storage hand-off,
`organization`, `pattern-preset`, `project-access` (single authorization
decision point, FR-002), `project-export`, `scene-generation`,
`semantic-moments` (B3), `usage` (B6). Plus `presentation/v1/v1.service.ts`
(the B7 edit surface).

Infrastructure:

- `infrastructure/auth/` — Better Auth boundary (`better-auth.config.ts`,
  guard, `me.controller`)
- `infrastructure/external/` — `queue.service`, `ffmpeg.service` +
  `FilterGraphBuilder`, official YouTube API integration, `transcription/`
  (OpenAI-compatible adapter), `mimo-llm.provider`
- `infrastructure/storage/` — MinIO service + interface (port)
- `infrastructure/database/` — Prisma service + repositories + edit-document
  persistence
- `infrastructure/workers/` — BullMQ workers + `worker-classes.ts` (B8)

Workers / queues by workload class (B8, `worker-classes.ts`):

| Class     | Queues                                        | Workers                                |
| --------- | --------------------------------------------- | -------------------------------------- |
| `network` | `source`, `analysis`, `content-understanding` | source, heatmap, content-understanding |
| `compute` | `export`, `scene-generation`                  | clip, scene-generation                 |
| `render`  | `render`                                      | render (concurrency 1)                 |
| `package` | `export-package`, `project-export`            | export-package, project-export         |

`WORKER_CLASSES` env selects classes per process; unknown token fails startup.

## 4. Prisma schema and migration history

24 models: `User`, `Organization`, `OrganizationMember`, `OrganizationInvitation`,
`AuditEvent`, `Session`, `Account`, `Verification` (Better Auth), `Job`, `Clip`,
`YoutubeConnection`, `OAuthCredential`, `Project`, `ProjectSource`,
`ProjectScene`, `ContentMap`, `ExportPackage`, `GeneratedClip`, `MediaAsset`,
`Artifact`, `EditRevision`, `RenderJob`, `UsageEvent`, `PatternPreset`.

10 migrations (all additive — no destructive change has shipped):

```
init → oauth+scene → pattern_preset → edit_document_tables → rights_confirmation
→ better_auth → content_map → export_package → organizations → audit_events
```

Key constraints relied on by Tier B/C:

- `EditRevision @@unique([clipId, revision])` — per-clip version history
- `Project.organizationId` — personal **or** org, never both
- `ContentMap.projectSourceId` + `segments Json` (not `sourceId`/`transcript`)
- `GeneratedClip.sourceId` exists (editor tenancy keys off `clip.userId`)

**Migration impact for Tier C:** retention purge (C3) needs no schema change if
it acts on existing `deletedAt`-style state; if soft-delete columns are missing
they must be added additively (expand-only).

## 5. Authentication flow and data model

- **Tier A (`940ef41`): migrated to Better Auth.** `better-auth.config.ts`:
  `basePath: /api/auth`, email+password enabled (`minPasswordLength: 8`),
  Google social provider **conditional on env**, 7-day session with 5-min cookie
  cache, pinned cookie prefix.
- `Session`/`Account`/`Verification` tables; session cookie read by
  `better-auth.guard.ts`; `me.controller` exposes the current user.
- **`requireEmailVerification: false`** with an inline comment pointing at
  PRD §16 — **no email transport exists anywhere** (verified: zero matches for
  send-verification/reset/mailer code). FR-001 (P0) is therefore only
  partially delivered: password reset and email verification cannot actually
  be sent. → **Tier C C2**.
- Organization authorization: `ProjectAccessService.resolve/requireView/
requireCapability` — personal project = creator only; org project = membership
  role (owner/admin/editor/viewer), 404 for non-members, 403 for capability
  failures. Consumed by v1 (B7) and project-scoped services (B5/B6).
- Google OAuth token vault encrypts tokens (`TOKEN_ENCRYPTION_KEY`,
  `auth-token-vault.service.ts`).

## 6. Heatmap extraction and spike detection

**Real, tested, and preserved** (per baseline §3):

- `YoutubeStudioProvider` — official Data API metadata and creator-authorized Analytics retention; falls back to semantic/duration discovery when retention is unavailable
  discovery otherwise (FR-008: discovery works without heatmaps — covered by
  B3 `semantic-moments.service.ts`).
- `application/services/scene-generation.service.ts` — merges heatmap top
  scenes with semantic candidates; each candidate carries
  `discovery: "heatmap" | …` provenance.
- `packages/shared/src/algorithm/merge.ts` — the spike-merging algorithm,
  with unit + e2e fixtures (`algorithm/__tests__/merge.test.ts`,
  `merge-e2e.test.ts`).

**Decision: preserve** — no replacement without benchmark evidence.

## 7. OpenReel integration status

**There is no external OpenReel dependency, iframe, or npm package.** "OpenReel"
appears as design inspiration only:

- `apps/web/docs/DESIGN.md` — studio timeline direction references the
  open-source OpenReel architecture (MIT).
- `packages/shared/src/studio-actions.ts` — legacy `StudioAction` union is
  **`@deprecated`** in favor of `packages/shared/src/timeline` (typed
  editing-tool registry); `Job.studioEdits` auto-seeds via
  `timelineFromStudioEdits`.
- `studio.controller/service` — import/export hooks that a signed URL "the
  OpenReel editor can import" (an integration seam, not an integration).

**Decision: refactor** legacy `StudioAction` → `timeline` (translation layer
already exists); no external OpenReel work is required or planned.

## 8. EDL / editor model and migration/legacy compatibility

- **Canonical model:** `EditDocumentV1` in
  `packages/shared/src/edit-document/` (`schema`, `reducer`, `commands`,
  `profiles`) with runtime zod validation at every boundary; invariants I-11
  (cue timing inside `[0, duration]`), I-12 (no overlapping cues), PROP-04
  (4-dp crop grid).
- **Persistence:** `EditRevision` rows are immutable, hashed, per-clip
  (`@@unique([clipId, revision])`); writes via `v1.service.createRevision`
  (≤100 commands/batch, `REVISION_CONFLICT` optimistic concurrency).
- **Legacy compatibility:** legacy `Clip` + `Job.studioEdits` coexist with
  `GeneratedClip` + `EditRevision`; `clip.mapper.ts` adapts; the strangler
  pattern keeps legacy routes untouched while v1 grew beside them.
- **B7 editor** (`/projects/[projectId]/editor`) is native — no iframe —
  and consumes only the v1 endpoints.

**Decision: preserve** the edit-document model; **replace** legacy studio
editing gradually (deprecation already marked).

## 9. FFmpeg / WebCodecs paths

- **Server FFmpeg is the real rendering path:** `ffmpeg.service.ts` builds
  arguments from typed fields; `FilterGraphBuilder` constructs filter graphs —
  never string-concatenated user/LLM input. Arabic captions route through
  libass/SRT with `drawtext` fallback (evidence in `docs/VIDEO-ENGINE.md` §4);
  bundled O10 fonts, no fontconfig (D-009).
- **Acquisition:** rights-gated original-media upload to private storage; no YouTube watch-URL downloading or undocumented scraping.
- **WebCodecs/WebGPU browser rendering: NOT IMPLEMENTED.** Verified: zero
  matches for `WebCodecs|VideoEncoder|WebGPU|OffscreenCanvas` in `apps/web/src`
  or `packages/`. The README claim of "browser-side WebCodecs/WebGPU rendering"
  is doc drift. The browser path exists only as an ADR intent.

**Decision: preserve** the FFmpeg path as primary (matches PRD §16 default
"server FFmpeg"); **correct the README** claim and defer browser rendering to
a future P2 slice.

## 10. Queue names, retry policy and job idempotency

8 queues: `source`, `analysis`, `content-understanding`, `export`,
`scene-generation`, `render`, `export-package`, `project-export`.

Retry policy (`queue.service.ts`): 2–3 attempts, exponential backoff
(base 5 000–10 000 ms), `removeOnComplete: { age: 3600, count: 100 }`.

Idempotency: producer-side BullMQ `jobId`s (e.g.
`export-${jobId}-${sceneIndex}-${uuid8}`), stage/artifact state persisted in
PostgreSQL (Redis is never the only source of truth), workers re-run from
persisted stage state. B8 guarantees one workload class per queue so a long
render cannot starve lightweight jobs.

**Decision: preserve.**

## 11. MinIO buckets, object keys, signed URLs

- **Single private bucket** `spikeclips-clips` (`MINIO_BUCKET` env), created
  lazily by `minio-storage.service.ts`; credentials from env only.
- **Object key strategy** (caller-built, prefix-scoped):
  - `clips/{projectId|jobId}/…` — uploads and renders
  - `exports/{projectId}/{exportId}.zip` — packages
  - keys are never returned to unauthorized clients (v1 serves state, not keys).
- **Signed downloads: HMAC-SHA256, two signers**, both with
  `timingSafeEqual` comparison and env-configurable TTL:
  - `v1-render-download-signer.ts` (`CLIP_SIGNING_SECRET`) for render files
  - `auth/export-download-signer.ts` for export ZIPs
  - authorization is checked **before** issuing (B4/B7: `requireExport`/
    `loadOwnedClip`), so a valid signature still maps to an owned resource.

**Decision: preserve**; Tier C only verifies TTL/secrets configuration in the
production env (C5/C6).

## 12. Test coverage, CI and deployment topology

| Suite                                   | Scope                                     | Count (at `454a3f0`)                    |
| --------------------------------------- | ----------------------------------------- | --------------------------------------- |
| `@spikeclip/shared`                     | algorithm, edit-document, captions, usage | 24 suites / 357 pass (360 incl. 3 skip) |
| `@spikeclip/api` unit                   | services, repos, workers, v1, auth        | 40 suites / 381 pass                    |
| `@spikeclip/web` (jest)                 | hooks, components, routes, editor         | 27 suites / 160 pass                    |
| API e2e (`test:e2e`)                    | full HTTP surface incl. v1, orgs, export  | 12 suites / 116 pass                    |
| Playwright (`test:ui`, `apps/web/e2e/`) | browser auth/projects/smoke               | CI-gated since C4 (`e2e-ui` job)        |

**CI (`ci.yml`):** `lint`, `prisma-validate`, `test` (shared + API + web with
coverage; Postgres + Redis service containers; FFmpeg installed; both DBs
migrated), `e2e` (API integration suites against service containers with
ephemeral secrets), `e2e-ui` (Playwright against dev servers started by
`webServer`; traces uploaded on failure), `backup-drill` (pg_dump → restore →
schema + per-table row-count diff against the migrated database),
`repo-map-check` (warn-only), `security-audit`, `build`.

**CI gaps:** closed by **C4** — web jest, API e2e and Playwright all run in
CI now; no suite gates only on a dev machine anymore.

**CD (`cd.yml`):** `docker-base` → `docker-build` → `docker-connectivity` →
`docker-push` (Docker Hub, `latest` on `main`), plus **`deploy-vps` (C6)**:
SSHes to the VPS and runs `scripts/deploy-vps.sh` (fetch → checkout SHA →
install → shared build → `prisma migrate deploy` → build → restart →
`/api/health` gate) with automatic rollback to the previous SHA on any
failure. Green no-op until the `VPS_*` secrets are configured (RUNBOOK §5).

**Known quirks:** single-file e2e jest runs can hang (full runs are reliable);
Redis eviction is now `noeviction` in compose (C5) — recreate the container
(`docker compose up -d redis`) to clear the old `allkeys-lru` warning.

## 13. Technical debt and security findings

| #    | Finding                                                                                                                                                                     | Severity          | Disposition                                                           |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------- | ----------------- | --- |
| S-1  | No email transport: verification/reset/invites cannot be delivered; `requireEmailVerification: false`                                                                       | **P0 (FR-001)**   | C2                                                                    |
| S-2  | No source duration/size cap on the acquisition path (studio upload has `UPLOAD_MAX_SIZE_BYTES`, source path does not)                                                       | P0 (PRD §10/§16)  | C3                                                                    |
| S-3  | No retention/purge policy for media, renders or deleted projects (only org-delete project transfer exists, FR-002)                                                          | P0 (§16)          | C3                                                                    |
| S-4  | ~~CI does not gate on web/e2e/Playwright suites~~ **resolved (C4): web jest in `test`, plus `e2e` + `e2e-ui` jobs on every PR**                                             | P0 (quality gate) | C4                                                                    |
| S-5  | ~~No runbooks; no `/metrics`; no verified backup/restore~~ \*\*resolved (C5): `docs/RUNBOOK.md`, token-gated `/api/metrics` (RED + queue-depth metrics), `scripts/backup-db | restore-db        | backup-drill.sh`with a CI`backup-drill` job\*\*                       | P0 (criterion 18) | C5  |
| S-6  | ~~CD has no deploy/migrate/rollback step~~ \*\*resolved (C6): `deploy-vps` job runs `scripts/deploy-vps.sh` over SSH — install → `prisma migrate deploy` → build → restart → health gate, auto-rollback to the previous SHA (exit 1) and loud manual-intervention failure (exit 2); activates when `VPS_*` secrets are set\*\*                        | P0                | C6                                                                    |
| S-7  | ~~README claims WebCodecs/WebGPU browser rendering that does not exist~~ \*\*resolved (C7): no WebCodecs/WebGPU code exists anywhere in `apps/`; README now states server-side FFmpeg is the verified render path and browser rendering is deferred to P2 (also fixed `docs/VIDEO-ENGINE.md` §7 and the stale CI description)\*\* | doc drift         | C7                                                                    |
| S-8  | ~~Performance targets (PRD §12) never benchmarked~~ \*\*resolved (C7): `scripts/bench-api.sh` + `docs/BENCHMARKS.md` — project-creation p95 **111.7 ms** vs the < 500 ms target (dev baseline; VPS re-run required pre-gate); benchmark also exposed and fixed the 20/min throttler leak (see S-12)\*\* | P0 (§16)          | C7                                                                    |
| S-9  | depcruise: 143 warnings, 5 module-level cycles (baseline, warn-only)                                                                                                        | debt              | tracked in repo-map/HOTSPOTS                                          |
| S-10 | Legacy `StudioAction` duplicate of `timeline` (already `@deprecated`)                                                                                                       | debt              | refactor later                                                        |
| S-11 | Single-file e2e jest hang; Redis eviction policy warning                                                                                                                    | minor             | documented; eviction fixed in compose (`noeviction`, C5) + RUNBOOK §6 |

**Security posture (verified working):** Better Auth sessions; server-side
authorization on every resource op (404/403 matrix + cross-tenant e2e tests in
B5/B6/B7); private MinIO bucket; HMAC short-lived signed downloads issued only
after authz; `@nestjs/throttler` global rate limit (`app.module.ts`); zod
validation at provider/DB boundaries; FFmpeg args from typed builders only;
secrets from env (`.env` gitignored, never committed); append-only audit trail
(B6); tenant-scoped repository queries.

## 14. Preserve / extend / refactor / replace decisions

| Subsystem                                 | Decision           | Notes                                                  |
| ----------------------------------------- | ------------------ | ------------------------------------------------------ |
| Spike-merge algorithm + heatmap discovery | **Preserve**       | §6; benchmark before any replacement                   |
| Multi-signal discovery (B3)               | **Preserve**       | semantic/audio/visual/heatmap provenance               |
| Edit-document model + `EditRevision` (B7) | **Preserve**       | immutable, versioned, zod-validated                    |
| Native editor UI                          | **Extend**         | timeline, undo/redo, autosave are documented gaps (P1) |
| FFmpeg render path + `FilterGraphBuilder` | **Preserve**       | primary renderer; browser path deferred                |
| Acquisition via authorized original upload | **Preserve**      | rights gate, size/type validation, private storage hand-off |
| Better Auth                               | **Extend**         | add email transport (C2); keep Google conditional      |
| `ProjectAccessService`                    | **Preserve**       | single authorization decision point                    |
| MinIO storage + HMAC signers              | **Preserve**       | verify prod TTL/secrets (C5/C6)                        |
| Queue/retry/idempotency + worker classes  | **Preserve**       | B8 isolation is production-ready                       |
| Legacy `StudioAction`/`Job.studioEdits`   | **Refactor**       | translation layer already in place → `timeline`        |
| Legacy `Clip` vs `GeneratedClip`          | **Strangler**      | migrate callers gradually; no big-bang rewrite         |
| README WebCodecs claim                    | **Replace (docs)** | state the FFmpeg reality; browser render = P2          |
| CI/CD                                     | **Extend**         | e2e + Playwright gates (C4), deploy step (C6)          |
| Retention/purge                           | **New**            | scheduled worker, env-configurable (C3)                |
| Email delivery                            | **New**            | `EmailProvider` port + Resend adapter (C2)             |

---

_Produced by the Tier C audit pass. Any implementation task that touches a
subsystem above must cite its decision row; changes to this table require a
follow-up audit note._
