# Hotspots & Architecture Observations

Churn snapshot 2026-12-14. Architecture scan refreshed 2026-12-28. "Churn" = number of historical commits touching the
file (full history, `git log --name-only`). Churn + size + fan-in mark
where care is due; none of the items below are bugs by themselves.

## 1. Churn & size hotspots

| File | Churn | LOC | Why |
|---|---|---|---|
| [apps/web/src/presentation/components/layout/Header.tsx](../../apps/web/src/presentation/components/layout/Header.tsx) | 17 | — | most-touched UI file; layout/identity changes ripple |
| [apps/web/src/app/page.tsx](../../apps/web/src/app/page.tsx) | 17 | — | marketing landing, frequent visual rework |
| `apps/web/src/app/dashboard/page.tsx` | 17 | (deleted) | churn now lives in `/projects` pages — migration in progress |
| [apps/api/src/main.ts](../../apps/api/src/main.ts) | 14 | 120 | global prefix, CORS, guards, worker startup — every infra change lands here |
| [apps/api/src/infrastructure/workers/clip.worker.ts](../../apps/api/src/infrastructure/workers/clip.worker.ts) | 14 | 331 | `export` queue worker; the largest worker — render/export orchestration in one file |
| [apps/api/src/presentation/jobs/jobs.controller.ts](../../apps/api/src/presentation/jobs/jobs.controller.ts) | 13 | 290 | biggest controller; 8 endpoints incl. create/process/export/progress |
| [apps/web/src/infrastructure/api/job-api.client.ts](../../apps/web/src/infrastructure/api/job-api.client.ts) | 13 | — | browser API client; grows with every endpoint |
| [apps/api/src/app.module.ts](../../apps/api/src/app.module.ts) | 12 | 74 | import hub for the whole API (fan-in of every module) |
| [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma) | 3+ | 353 | 15 models, two eras (see DATA-MODEL) |

Rule of thumb: if a PR touches one of these, expect broad blast radius —
prefer small, isolated steps and run the focused test suite first.

## 2. Module-level cycles / direction inversions

Latest CI architecture scan (2026-12-28): **516 modules, 686 dependencies, 136 warnings, 0 errors; 0 file-level circular imports and 7 detected module-level cycle paths across 5 recurring cycle families.** The module-level cycles below are *cross-module* fan-ins that form loops at the coarse granularity used in `graph.mmd`; they are dependency-direction violations to refactor, and they are the reason `.dependency-cruiser.cjs` keeps the rules below.

- `api/infra/database ⇄ api/application`
  - `application/*module.ts` NestJS wiring registers concrete
    `infrastructure/database/repositories/*` providers. **Accepted
    exception** (DI registration point) — the rule excludes `*.module.ts`.
  - `prisma-render-job.repository.ts` etc. (infra) still import
    application types in places — candidate for moving shared types to
    domain so the edge disappears.
- `api/infra/database → api/application → api/infra/workers → api/infra/render → api/infra/database`
  - Longest loop; a cleanup of the last hop (render → database, e.g.
    `edit-document` persistence types imported from application) breaks it.
- `api/application ⇄ api/infra/external`
  - `queue.service` (infra) imports application DTO types; application
    services consume the queue. Move job payload types into
    `packages/shared` or domain to break the edge.
- `shared/core ⇄ shared/algorithm` and `shared/core ⇄ shared/edit-document`
  - Caused by the re-exporting barrel `packages/shared/src/index.ts`
    (`export * from "./algorithm"; export * from "./edit-document";`) plus
    `algorithm/merge.ts` importing `../types`. Not a runtime circular
    import, but any change to the barrel touches everything; prefer
    importing subpath entries in tooling code.

## 3. Cross-layer leaks (presentation → database)

Several presentation modules import `api/infra/database` repositories
directly (`presentation/clips`, `jobs`, `projects`, `studio`, `v1`,
`youtube`). This bypasses the domain repository ports and makes
controllers hard to test. Target: controllers → application use-cases →
domain ports. The `api-application-no-prisma-direct` rule polices the
application layer; an equivalent presentation-layer rule is the next
addition (see `.dependency-cruiser.cjs` comments).

## 4. Orphan files (dependency-cruiser `no-orphans`, warn)

~128 files are not imported by anything. Most are legitimate (tests,
worker bootstraps, Next.js pages, DTOs). Genuine deletion candidates among
them worth a periodic look:

- PR #43 removed the unused `mcp-client.ts`, `youtube-studio-mcp.service.ts`,
  and unused token-vault service. YouTube contracts now live in
  `domain/ports/youtube.types.ts`; the infrastructure `types.ts` file is
  retained only as a deprecated compatibility re-export.

## 5. Notable smells

1. **YouTube domain type inversion — resolved by PR #43.**
   [apps/api/src/domain/ports/youtube-studio.provider.ts](../../apps/api/src/domain/ports/youtube-studio.provider.ts)
   now imports pure contracts from `domain/ports/youtube.types.ts`.
   Infrastructure retains a deprecated re-export for compatibility; new
   domain code must not import from that infrastructure path.
2. **Catch-all API proxy doubles the API surface** — any Next.js API change
   is really a NestJS change; the web route table in ENTRYPOINTS is the
   proxy, not the API.
3. **`main.ts` + `app.module.ts` as startup monocle** — workers start in
   the API process; failure/isolation boundaries between HTTP and worker
   boot are implicit.
4. **Two API eras in one tree** (`presentation/jobs`+`clips` vs
   `presentation/projects`+`studio`+`v1`) — the v1/M1-10 generation is the
   forward path; plan demotion of the legacy controllers, don't extend
   them.

## 6. Enforced rules (`.dependency-cruiser.cjs`)

| Rule | Severity | State |
|---|---|---|
| `no-circular` (file-level) | error | passing |
| `domain-is-pure` (no NestJS/Prisma/BullMQ/`@spikeclip/shared`) | error | passing |
| `domain-no-self-infra` | error | passing (§5.1 is a types-only edge) |
| `api-application-no-presentation` | error | passing |
| `api-application-no-prisma-direct` (`.module.ts` exempt) | error | passing |
| `no-orphans` | warn | informational |

CI runs these warn-only (`repo-map-check`); promotion to error-blocking is
the follow-up once §2–§3 are cleaned.
