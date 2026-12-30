# Domain Model & Artifact Lifecycle

## 1. Modeling principles

- Domain records represent business concepts; artifacts represent immutable processing outputs.
- Every processing result is versioned.
- Every generated moment/clip is traceable to source time ranges.
- Tenant ownership is explicit.
- Use database constraints for uniqueness and referential integrity.
- Avoid storing large media blobs in PostgreSQL.
- Store only object keys and metadata in the database.
- Model statuses as explicit enums/state machines.
- Use soft deletion only where retention/legal requirements demand it; define hard-delete workflows for media.

## 2. Core entities

### User
Better Auth owns authentication identity and session tables. Application profile may extend the Better Auth user ID. Do not duplicate passwords or session secrets.

### Organization
Represents an agency/team workspace. Created by a user who becomes its sole `owner`. Roles: `owner | admin | editor | viewer` (the matrix in SECURITY-AUTH.md §6). Always retains at least one owner.

### OrganizationMember
Links a user to an organization with a role. Unique per (organization, user).

### OrganizationInvitation
Token-based membership invitation (no email delivery provider yet, PRD §16): unique random token digest (SHA-256 at rest), invited email and role (`admin | editor | viewer` — ownership is never invited), status `pending | accepted | rejected | revoked`, 7-day expiry. The plaintext token is returned exactly once at creation and never on reads; acceptance is single-use and never re-roles an existing member.

### Project
Belongs to a personal owner (`organizationId` null) or an organization. Stores project name, mode, settings and lifecycle status. Organization projects are governed by the member's role in the owning organization; deleting the organization transfers them to the deleting owner's personal workspace (never deletes them).

### SourceVideo
Canonical source identity, platform metadata, source URL, source owner/rights assertion and metadata snapshot.

### PipelineRun
One processing attempt using a versioned settings snapshot.

### StageExecution
One execution of one stage within a run; stores state, attempts, timings, error classification and input/output artifact references.

### MediaAsset
Metadata for an original or derived media file in object storage.

### Artifact
Typed immutable output produced by a stage. Examples: prepared media, ContentMap, candidate set, composition plan, caption track, EDL, render, QA report, export package.

### ContentMap
Structured understanding of the source: languages, transcript segments, speakers, scenes, chapters, topics and semantic moments.

### CandidateMoment
A possible clip interval, discovery method, category, confidence and evidence references.

### RankedMoment
Candidate score breakdown, ranking model/version, explanation and rank.

### Clip
A selected and optimized source interval with production lifecycle state.

### CompositionPlan
Timestamped crop/layout keyframes.

### CaptionTrack
Caption segments, timing, direction, language and style.

### EditDecisionList
Versioned non-destructive timeline with source, composition, captions, overlays, audio and effects.

### RenderJob
Renderer, EDL version, execution status, output artifact and resource usage.

### QualityReport
Technical/visual/content checks and outcome.

### ExportPackage
Set of validated artifacts packaged for download.

### AuditEvent
Security and administrative actions with actor, tenant, target and timestamp. **Implemented (B6)**: append-only (no update/delete path), deliberately without foreign keys so rows outlive their subjects, `action` is a closed set (`domain/audit-actions.ts`), writes are best-effort, and invitation tokens are excluded from metadata by design.

## 3. Relationship diagram

```mermaid
erDiagram
  USER ||--o{ PROJECT : owns
  ORGANIZATION ||--o{ ORGANIZATION_MEMBER : has
  USER ||--o{ ORGANIZATION_MEMBER : joins
  ORGANIZATION ||--o{ PROJECT : owns
  PROJECT ||--|| SOURCE_VIDEO : references
  PROJECT ||--o{ PIPELINE_RUN : has
  PIPELINE_RUN ||--o{ STAGE_EXECUTION : contains
  PROJECT ||--o{ MEDIA_ASSET : stores
  STAGE_EXECUTION ||--o{ ARTIFACT : produces
  PROJECT ||--o{ CANDIDATE_MOMENT : discovers
  CANDIDATE_MOMENT ||--o| RANKED_MOMENT : ranked_as
  PROJECT ||--o{ CLIP : contains
  CLIP ||--o{ EDL : versions
  EDL ||--o{ RENDER_JOB : renders
  RENDER_JOB ||--o| QUALITY_REPORT : validates
  PROJECT ||--o{ EXPORT_PACKAGE : exports
```

## 4. Proposed key fields

### Project
- `id`
- `ownerUserId`
- `organizationId?`
- `name`
- `status`
- `automationMode`
- `settingsJson` (validated schema/version)
- `createdAt`, `updatedAt`, `archivedAt?`

### SourceVideo
- `id`
- `projectId`
- `platform`
- `platformVideoId`
- `canonicalUrl`
- `title`
- `description?`
- `channelId?`
- `durationSeconds`
- `publishedAt?`
- `metadataSnapshot`
- `rightsAssertionId`
- `createdAt`

### PipelineRun
- `id`
- `projectId`
- `runNumber`
- `status`
- `settingsSnapshot`
- `pipelineVersion`
- `startedAt?`
- `completedAt?`
- `createdByUserId`

### StageExecution
- `id`
- `pipelineRunId`
- `stageKey`
- `stageVersion`
- `status`
- `attempt`
- `idempotencyKey`
- `inputArtifactIds`
- `outputArtifactIds`
- `startedAt?`
- `completedAt?`
- `errorCode?`
- `errorDetailsSafe?`
- `correlationId`

### Artifact
- `id`
- `projectId`
- `pipelineRunId`
- `stageExecutionId`
- `type`
- `version`
- `storageKey?`
- `jsonPayload?`
- `mimeType?`
- `sizeBytes?`
- `checksum?`
- `provenance`
- `createdAt`

Use JSON payload only for versioned domain documents with schema validation. Large structured collections such as transcript segments may need normalized tables or partitioned records based on query requirements.

## 5. Artifact versioning

Artifact identity is immutable. New output creates a new artifact version/record. A "current" pointer may be maintained on the parent aggregate for convenient access.

Artifact provenance must include:
- stage key and version.
- input artifact IDs and checksums.
- configuration snapshot/hash.
- provider and model versions where applicable.
- renderer version where applicable.
- timestamps and correlation ID.

## 6. EDL versioning

- EDL v1 is created from approved clip, composition plan and caption track.
- Each manual or AI edit creates a new EDL version or an immutable operation in an edit history.
- Render jobs bind to a specific EDL version.
- Changing an EDL never mutates a previous render.
- Undo/redo operates on typed edit operations.
- A render can be reproduced from the same EDL, source assets and renderer version subject to deterministic engine constraints.

## 7. Tenant ownership rules

A resource is accessible only when:
- It belongs to the authenticated user; or
- It belongs to an organization where the user has a sufficient role/permission.

Every service method must receive a trusted actor/tenant context. Do not accept owner IDs from client input as proof of access. Test cross-tenant IDOR cases.

Implemented (B5): project-scoped services resolve access through a single
`ProjectAccessService` — personal project (creator) or organization project
(member role). Non-members receive 404 (IDs are not probeable); members
without the capability receive 403. Organization routes resolve membership
the same way in `OrganizationService`.

## 8. Retention and deletion

Decided:
- **Organization deletion behavior (B5)**: owner-only; the organization's
  projects are transferred to the deleting owner's personal workspace before
  the row is removed; members and invitations cascade away.

Open decision before production:
- Source asset retention period.
- Generated clip retention period.
- Soft-delete grace period.
- Legal hold and rights takedown handling.
- Whether artifacts can be reprocessed after source deletion.

Deletion must remove object storage assets and derived artifacts according to policy, with auditable completion. Failed deletion must be retried and surfaced.
