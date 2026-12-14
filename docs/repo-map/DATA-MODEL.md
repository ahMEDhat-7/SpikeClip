# Data Model

Source of truth: [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma)
(PostgreSQL 18, Prisma). 15 models. `reads-writes` edges in `graph.json`
connect files that touch each table.

## Entities

| Model | Role | Key relations |
|---|---|---|
| `User` | auth account (Better Auth / legacy JWT) | `Job[]`, usage |
| `Job` | one analysis run for a YouTube source (heatmap era) | `Clip[]`, `ProjectScene[]`, user |
| `Clip` | candidate scene/clip from a job | job |
| `Project` | new project entity (projects workspace) | `ProjectSource[]` |
| `ProjectSource` | source video inside a project | project, `ProjectScene[]` |
| `ProjectScene` | detected scene in a project source | source |
| `GeneratedClip` | final generated clip (renderable) | project, `RenderJob[]` |
| `MediaAsset` | stored media (original/audio/proxy/output) with checksum, used by the edit-document persistence layer | |
| `Artifact` | pipeline artifact (immutable, versioned) | |
| `EditRevision` | versioned EDL/document revision (non-destructive edits) | clip, `MediaAsset` context |
| `RenderJob` | render execution state for a clip/revision | `GeneratedClip?`, progress |
| `YoutubeConnection` | per-user YouTube OAuth connection state | user |
| `OAuthCredential` | OAuth token storage (YouTube) | user |
| `UsageEvent` | usage/cost accounting events (FR-019) | user |
| `PatternPreset` | reusable scene-detection / editing presets | |

## Two generations coexist

The **Job/Clip** models are the original heatmap-analysis generation;
**Project/ProjectSource/ProjectScene/GeneratedClip/EditRevision/RenderJob/
MediaAsset/Artifact** are the new edit-document (M1-10, "v1") generation
backing the Clip Studio. Both are live: `presentation/jobs` and
`presentation/clips` serve the first; `presentation/projects`,
`presentation/studio`, `presentation/v1` serve the second. Migration
direction per `REPOSITORY-BASELINE.md`: strangler, adapters beside legacy
records, legacy removal only after parity.

## In-memory / non-postgres state

- **Redis**: BullMQ queues (`analysis`, `export`, `source`,
  `scene-generation`, `project-export`, `render` — names in
  [`packages/shared/src/constants.ts`](../../packages/shared/src/constants.ts))
  and progress pub/sub channels. **Not** a source of truth — stage/render
  state is in Postgres (`RenderJob`, `Job.status`).
- **MinIO**: media binary storage; `MediaAsset` rows are the metadata +
  object keys, never public.

## Edit-document contract

The EDL is a **versioned, command-based, non-destructive document** defined
once in
[`packages/shared/src/edit-document/`](../../packages/shared/src/edit-document/):
`commands.ts` (typed edit commands) → `reducer.ts` → `canonicalize.ts` /
`hash.ts` → `compiler.ts` (profile → render plan). `schema.ts`/`parse.ts`
provide runtime validation. Persisted per revision in `EditRevision`;
server bootstrap decision: `baseRevision = 0` has no stored document, so the
server derives one from the clip's `MediaAsset` (see
`apps/api/src/presentation/v1/v1.service.ts`).

## Notes

- No orgs/tenant tables yet — PRD FR-002 (organizations, P1) is not yet in
  the schema; tenant scoping is per-`userId` today.
- `UsageEvent` exists and is the accounting hook for cost visibility.
