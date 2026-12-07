/**
 * M1-05 repository ports for the v1 edit-document persistence layer
 * (EDIT-DOCUMENT.md §7, PROP-09/PROP-10, TECH-13).
 *
 * Tenant-scoping contract (TECH-13 — proven by the 2-tenant spike):
 * - Read/mutation methods that take `tenantUserId` MUST traverse the
 *   ownership join; `MediaAsset.projectId` / `Artifact.projectId` are
 *   index-only conveniences and are never the sole authorization source
 *   (they are re-verified through the `Project → User` join).
 * - Cross-tenant reads return `null`; cross-tenant writes throw
 *   `PersistenceError("RESOURCE_NOT_FOUND")` (HTTP 404; indistinguishable
 *   from "does not exist" — no tenant leak).
 */
import type {
  MediaAssetDto,
  MediaAssetKind,
  MediaAssetRecord,
  ArtifactDto,
  ArtifactRecord,
  ArtifactType,
  EditRevisionRecord,
  RenderJobDto,
  RenderJobRecord,
  UsageEventKind,
  UsageEventRecord,
} from "./edit-document-records";

// ──────────────────────────────────────────────────────────────────────────
// MediaAsset
// ──────────────────────────────────────────────────────────────────────────

export const MEDIA_ASSET_REPOSITORY = "MEDIA_ASSET_REPOSITORY";

export interface MediaAssetRepository {
  /** Tenant-scoped read: verifies `asset.projectId` via Project→User. Null = not visible. */
  findByAssetId(assetId: string, tenantUserId: string): Promise<MediaAssetDto | null>;

  /** Internal record (contains bucket/storageKey) — same tenant check. */
  findRecordById(assetId: string, tenantUserId: string): Promise<MediaAssetRecord | null>;

  create(data: {
    projectId?: string | null;
    kind: MediaAssetKind;
    bucket: string;
    storageKey: string;
    sha256: string;
    bytes: string; // ByteCountString
    contentType: string;
    probeJson?: unknown;
    createdBy?: string | null;
  }): Promise<MediaAssetRecord>;

  /** App-level dedupe probe (no FK to project — tenant check belongs to caller). */
  findDedupe(sha256: string, bytes: string, kind: MediaAssetKind): Promise<MediaAssetRecord | null>;

  deleteById(assetId: string): Promise<void>;
}

// ──────────────────────────────────────────────────────────────────────────
// Artifact
// ──────────────────────────────────────────────────────────────────────────

export const ARTIFACT_REPOSITORY = "ARTIFACT_REPOSITORY";

export interface ArtifactRepository {
  /** Tenant-scoped read via `projectId → Project → User`. Null = not visible. */
  findByArtifactId(artifactId: string, tenantUserId: string): Promise<ArtifactDto | null>;

  findRecordById(artifactId: string, tenantUserId: string): Promise<ArtifactRecord | null>;

  /** Tenant-scoped list through the clip join (the authoritative path). */
  findByRenderJob(jobId: string, tenantUserId: string): Promise<ArtifactRecord | null>;

  create(data: {
    projectId?: string | null;
    type: ArtifactType;
    version: number;
    hash: string;
    payload?: unknown;
    mediaAssetId?: string | null;
    stageExecutionId?: string | null;
  }): Promise<ArtifactRecord>;

  deleteById(artifactId: string): Promise<void>;
}

// ──────────────────────────────────────────────────────────────────────────
// EditRevision
// ──────────────────────────────────────────────────────────────────────────

export const EDIT_REVISION_REPOSITORY = "EDIT_REVISION_REPOSITORY";

export interface EditRevisionRepository {
  /**
   * Append a revision. Tenant-scoped: clip ownership verified first.
   * - Duplicate `(clipId, revision)` → `REVISION_CONFLICT` (409).
   * - `idempotencyKey` reuse with the SAME document hash → idempotent,
   *   returns the existing record; different hash → `IDEMPOTENCY_KEY_CONFLICT` (409).
   */
  create(data: {
    tenantUserId: string;
    clipId: string;
    revision: number;
    hash: string;
    document: unknown;
    idempotencyKey?: string | null;
    createdBy?: string | null;
  }): Promise<EditRevisionRecord>;

  findByClip(clipId: string, tenantUserId: string): Promise<EditRevisionRecord[]>;

  findByRevision(clipId: string, revision: number, tenantUserId: string): Promise<EditRevisionRecord | null>;

  /**
   * Retention guard (PROP-09): throw `EDIT_HISTORY_REQUIRES_RETENTION` (409)
   * if the clip has ANY revision. Callers MUST call this before deleting a
   * clip that may carry revision history.
   */
  assertNoEditHistory(clipId: string, tenantUserId: string): Promise<void>;

  deleteById(revisionId: string, tenantUserId: string): Promise<void>;
}

// ──────────────────────────────────────────────────────────────────────────
// RenderJob
// ──────────────────────────────────────────────────────────────────────────

export const RENDER_JOB_REPOSITORY = "RENDER_JOB_REPOSITORY";

export interface RenderJobRepository {
  /**
   * Create (or return the existing) a job. Tenant-scoped via clip join.
   * `dedupeKey` reuse returns the existing record (dedupe, not 409).
   * `editRevisionId` must exist and be tenant-visible (FK is Restrict).
   */
  create(data: {
    tenantUserId: string;
    clipId: string;
    editRevisionId: string;
    dedupeKey: string;
    rendererVersion: string;
    profileId: string;
    profileVersion: number;
    profileHash: string;
  }): Promise<RenderJobRecord>;

  findByJobId(jobId: string, tenantUserId: string): Promise<RenderJobDto | null>;

  /** Internal record for worker/lease operations — same tenant join. */
  findRecordById(jobId: string, tenantUserId: string): Promise<RenderJobRecord | null>;

  findByClip(clipId: string, tenantUserId: string): Promise<RenderJobRecord[]>;
}

// ──────────────────────────────────────────────────────────────────────────
// UsageEvent
// ──────────────────────────────────────────────────────────────────────────

export const USAGE_EVENT_REPOSITORY = "USAGE_EVENT_REPOSITORY";

export interface UsageEventRepository {
  log(data: {
    clipId?: string | null;
    renderJobId?: string | null;
    kind: UsageEventKind;
    bytes?: string | null; // ByteCountString
    durationMs?: number | null;
  }): Promise<UsageEventRecord>;

  /** Tenant-scoped read (TECH-13): job's clip ownership verified first. */
  findByRenderJob(renderJobId: string, tenantUserId: string): Promise<UsageEventRecord[]>;
}
