# Module Map

34 modules (snapshot 2026-12-14): `shared/{core,captions,edit-document,algorithm}` +
13 API infra + 10 API presentation + application/domain/app-shell + 7 web. Edges below are aggregated from
`graph.json` (`imports`); direction = "left imports right".

## apps/api (NestJS)

### `api/app-shell` — `apps/api/src/{main.ts, app.module.ts}`, `health/`
Composition root. `app.module.ts` wires all 16 feature modules, global
guards/interceptors, Prisma, Redis, MinIO, Sentry, and starts workers in the
same process. `main.ts` sets the `/api` global prefix and bootstraps.

### `api/presentation/*` — HTTP boundary (`apps/api/src/presentation/`)
Feature folders: `jobs`, `clips`, `projects`, `studio`, `youtube`, `music`,
`payments`, `v1` (versioned API), plus cross-cutting `filters` and
`interceptors`.

- `api/presentation/jobs` — job/scene lifecycle, export and progress
  (SSE-style polling via `progress-subscriber`). Imports application
  use-cases, auth, queue, storage, redis.
- `api/presentation/clips` — clip CRUD + signed download issuance.
- `api/presentation/projects` — project/source/scene/clip controllers.
- `api/presentation/studio` — Clip Studio API surface.
- `api/presentation/v1` — versioned (M1-10) clip/file/render endpoints
  with problem-details filter and body-size middleware.
- `api/presentation/youtube` — YouTube OAuth connect/disconnect/sync.
- `api/presentation/music`, `api/presentation/payments` — music upload,
  Stripe checkout/portal.

**Note:** several presentation modules import `api/infra/database`
(repositories) directly — see [HOTSPOTS.md](./HOTSPOTS.md).

### `api/application` — use cases, DTOs, mappers (`apps/api/src/application/`)
`services/` (media-acquisition, pattern-preset, project-export,
scene-generation), `use-cases/`, `dto/`, `mappers/`. Depends on domain +
infrastructure adapters; the application→infrastructure edges are where
DI adapters are injected at the class level (NestJS constraint: providers
must be concrete). The `*module.ts` NestJS wiring files are the accepted
registration point and are exempt from the "no direct prisma" cruise rule.

### `api/domain` — ports, entities, logic (`apps/api/src/domain/`)
Pure TypeScript: `entities/`, `value-objects/`, `ports/` (repository +
provider interfaces), `repositories/` (abstract), `services/`,
`errors/`, `exceptions/`. **No NestJS, Prisma or BullMQ imports** —
verified by the `domain-is-pure` / `domain-no-self-infra` cruise rules
(0 violations).

### `api/infra/*` — adapters (`apps/api/src/infrastructure/`)

| Module | Contents |
|---|---|
| `api/infra/auth` | JWT guard + `@Public`, auth controller (Google OAuth, sessions), `auth.service` |
| `api/infra/database` | `prisma.service`, `prisma.module`, `repositories/` (Prisma impls of domain ports), `edit-document/` persistence (media assets, edit revisions, render jobs) |
| `api/infra/external` | `queue.service` (all BullMQ producers + the shared worker), provider clients |
| `api/infra/redis` | progress pub/sub (`progress-subscriber`), redis service |
| `api/infra/render` | render worker, render processor (FFmpeg), render job persistence glue |
| `api/infra/storage` | MinIO object storage, signed URLs |
| `api/infra/workers` | BullMQ workers: `analysis` (heatmap), `export` (clip), `source`, `scene-generation`, `project-export` |
| `api/infra/youtube` | YouTube Data/Studio API client, types, OAuth |
| `api/infra/config` | typed env/config loading |
| `api/infra/sentry` | Sentry init/edge wiring |

## apps/web (Next.js 16 / React 19)

- `web/app` — `src/app/` pages (12: marketing, `/login`, `/projects`,
  `/projects/:projectId/{,studio,editor}`, `/profile`) **and** the
  `/api/[...path]/route.ts` catch-all proxy that forwards every `/api/*`
  request (all verbs, cookie-forwarding) to the NestJS API at
  `INTERNAL_API_URL`. The Next app owns no business API.
- `web/presentation` — React components (`components/layout/`,
  providers), the main UI layer.
- `web/application` — client-side orchestration (page-level call
  sequences against `web/infrastructure`).
- `web/domain` — `entities/`, `ports/` (e.g. `job-api.port.ts`),
  `data/` — browser-side typed models.
- `web/infrastructure` — `api/` HTTP clients (e.g. `job-api.client.ts`)
  implementing web domain ports; talks to its own origin (`/api/*`),
  which is proxied to NestJS.
- `web/lib` — helpers (auth client, utils).
- `web/app-shell` — `middleware.ts`, `layout.tsx`-adjacent scaffolding,
  test setup.

## packages/shared

- `shared/core` — entry `index.ts`, `types.ts`, `constants.ts`
  (incl. `QueueName` constants), `enums.ts`, `studio-actions.ts`,
  `ai-context.ts`.
- `shared/captions` — caption/typography model (RTL-aware).
- `shared/core` also contains `edit-document/` (the versioned EDL
  contract: `commands.ts`, `reducer.ts`, `parser`, `compiler.ts`,
  `profiles.ts`, `schema.ts` — used by both api and web) and
  `algorithm/` (heatmap spike detection/merging).

## Dependency direction summary

```
web:      presentation → application → domain ← infrastructure
api:      presentation → application → domain ← infrastructure
shared:   core ⇄ captions  (cycle — see HOTSPOTS)
```

`api/domain` is the fan-in peak (15 module dependents) — the right shape.
`api/infra/database` and `api/infra/storage` are also high fan-in
adapters (each 10).
