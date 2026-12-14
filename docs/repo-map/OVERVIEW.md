# SpikeClip Repository Overview

Machine-generated tables and counts live in [graph.json](./graph.json),
[graph.mmd](./graph.mmd) and [ENTRYPOINTS.md](./ENTRYPOINTS.md) — regenerate
them with `pnpm repo-map` after structural changes. This file is
hand-maintained prose; counts quoted here are a snapshot from 2026-12-14.

## Shape

- **pnpm workspace, 3 packages**: `apps/api` (NestJS 11), `apps/web` (Next.js 16 / React 19), `packages/shared` (typed contracts).
- **Monolith + workers**: one NestJS app owns HTTP, auth, and queue production; long media work runs in BullMQ workers in the same app tree.
- **Frontend is a thin SPA shell**: `apps/web` has one API route — a catch-all proxy.

## Entry surfaces (summary — full tables in [ENTRYPOINTS.md](./ENTRYPOINTS.md))

- **71 NestJS REST handlers** under global prefix `/api` (`app.setGlobalPrefix("api")`, [apps/api/src/main.ts](../../apps/api/src/main.ts)).
- **1 Next.js API route**: `apps/web/src/app/api/[...path]/route.ts` **reverse-proxies every `/api/*` request to the NestJS API** (`INTERNAL_API_URL`). The Next.js app owns no business API of its own.
- **12 web pages** under `apps/web/src/app/` (marketing, `/login`, `/projects/:projectId/{studio,editor}`).
- **6 BullMQ queues**: `analysis`, `export`, `source`, `scene-generation`, `project-export`, `render` (names in [packages/shared/src/constants.ts](../../packages/shared/src/constants.ts)).
- **15 Prisma models** in [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma).

## Module graph

`graph.json` (machine-readable) + `graph.mmd` (Mermaid) hold **525 nodes / 597 edges**:

| Edge type | Count | Meaning |
|---|---|---|
| `imports` | 88 | module → module import (aggregated from file-level depcruise data) |
| `handled-by` | 88 | route/page → implementing file |
| `belongs-to` | 382 | file → module |
| `reads-writes` | 27 | file → Prisma table |
| `publishes` / `consumes` | 7 / 6 | file → queue |

### Module-level cycles (known, to be refactored — see [HOTSPOTS.md](./HOTSPOTS.md))

```
api/infra/database ⇄ api/application
api/infra/database → api/application → api/infra/workers → api/infra/render → api/infra/database
api/application ⇄ api/infra/external
shared/core ⇄ shared/captions
```

### Highest fan-in modules (most depended-upon)

`api/domain` (15) · `api/infra/database` (10) · `api/infra/storage` (10) · `api/infra/auth` (6) · `api/infra/redis` (6) · `api/infra/external` (5) · `api/application` (5) · `api/infra/youtube` (4)

## Layering as intended

```
NestJS (apps/api)                       Next.js (apps/web)
presentation (controllers)      ▲       app (pages + /api proxy)
         │                       │       presentation (components/providers)
application (use-cases, DTOs)   │       application  (client-side orchestration)
         │                       │       domain       (entities/ports/data)
domain (ports, entities, logic) ┴──────► infrastructure (api client)
         ▲
infrastructure (prisma, redis, storage, render, workers, youtube)

packages/shared — shared types, edit-document contract, queue names
```

Architecture rules are enforced (warning) by dependency-cruiser — see
[`.dependency-cruiser.cjs`](../../.dependency-cruiser.cjs): no circular
imports, domain purity (no NestJS/Prisma/BullMQ imports), application must not
import presentation or the data-access layer, no orphan files.
