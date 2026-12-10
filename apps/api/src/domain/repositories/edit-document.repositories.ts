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
  RenderJobErrorCode,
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

  /**
   * Unscoped internal read for the render worker (M1-08): the document's
   * `source.assetId` names a media asset the render job is allowed to
   * consume (the job was created tenant-scoped against the same clip).
   * Internal-only — NEVER reachable from a controller.
   */
  findInternalById(assetId: string): Promise<MediaAssetRecord | null>;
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

  /**
   * Unscoped read for the render worker (M1-08): the queue payload is an
   * already-authorized `RenderJob`, whose `clipId`/`editRevisionId`
   * survived tenant-scoped checks at job creation. Internal-only — NEVER
   * reachable from a controller (same pattern as
   * `RenderJobRepository.findForWorker`).
   */
  findForWorker(revisionId: string): Promise<EditRevisionRecord | null>;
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

  // ── Worker lifecycle (M1-08, EDIT-DOCUMENT.md §11.1–§11.3) ──────────────
  // Internal-only methods: the render worker is a trusted server component
  // and has no tenant context. They are NEVER reachable from a controller.

  /** Unscoped read for the worker (queue payload is already a job id). Null = unknown id. */
  findForWorker(jobId: string): Promise<RenderJobRecord | null>;

  /**
   * Unscoped §9.3 key lookup for the worker: the owning clip's project id
   * (job → clip → project join). Null = clip/project gone (restricted
   * FK makes this unreachable for a live job, but fail closed anyway).
   */
  findProjectIdForWorker(clipId: string): Promise<string | null>;

  /**
   * C-10 `claimRenderJob` — CAS on `(id, leaseExpiresAt, attempt)` (§11.3).
   * - `queued` → `running` (progress reset to null, lease = now + ttl).
   * - `running` with an EXPIRED lease → reclaimed: with attempts remaining
   *   the row first returns to `queued` with `attempt + 1` (exactly one
   *   winner; D8), then that winner claims it; with no attempt remaining
   *   the row becomes terminal `interrupted`
   *   (`errorCode = INTERRUPTED_LEASE_EXPIRED`).
   * Returns the claimed record, or null when the job is not claimable
   * (terminal, or a live lease held by another worker).
   */
  claim(jobId: string, workerId: string, now: Date, leaseTtlMs: number): Promise<RenderJobRecord | null>;

  /**
   * Extend the lease of a job this worker holds. False when the lease was
   * lost (different `lockedBy`, terminal row or expired-lease reclaim by
   * another worker) — the caller must abort without further writes.
   */
  heartbeat(jobId: string, workerId: string, now: Date, leaseTtlMs: number): Promise<boolean>;

  /**
   * Monotonic progress within the attempt (X-03): accepted only while this
   * worker holds a live `running` lease and `progress` strictly increases.
   * False when the lease is no longer ours (caller aborts).
   */
  updateProgress(jobId: string, workerId: string, progress: number): Promise<boolean>;

  /**
   * §11.3 cancellation request. `queued` → terminal `cancelled`
   * immediately; `running` → sets `cancelRequestedAt` (derived
   * `cancelling`) for the worker to honour; terminal → no-op. Returns the
   * post-state record.
   */
  requestCancel(jobId: string, now: Date): Promise<RenderJobRecord | null>;

  /**
   * Running → terminal `cancelled` for the worker that holds the lease —
   * only after the child is stopped and temp files are cleaned (§11.3).
   * False when the lease is no longer ours (stale worker writes nothing).
   */
  markCancelled(jobId: string, workerId: string, now: Date): Promise<boolean>;

  /**
   * §11.3 failure transition for the worker holding the lease:
   * - transient && attempts remain → `queued`, `attempt + 1`, lease cleared,
   *   progress reset (BullMQ redelivers with the §11.3 backoff);
   * - otherwise → terminal `failed` with the §14.1 `errorCode` and a
   *   sanitized message.
   * Returns `"requeued" | "failed"`; false when the lease is no longer ours.
   */
  fail(
    jobId: string,
    workerId: string,
    outcome: { code: RenderJobErrorCode; message: string; transient: boolean },
    now: Date,
  ): Promise<"requeued" | "failed" | null>;

  /**
   * Terminal success CAS (§11.2): only from `running` while this worker
   * holds the lease; sets `progress = 100`, `completedAt`, and
   * `status = completed | completed_with_warnings`. The job's artifact
   * link is a separate CAS (`stageAndCommit` → `artifactId IS NULL`), so a
   * second completion attempt can never attach a second artifact.
   */
  complete(
    jobId: string,
    workerId: string,
    status: "completed" | "completed_with_warnings",
    now: Date,
  ): Promise<boolean>;

  /**
   * §12 QA report inline write (D9: no QualityReport table in M1). Only
   * from `running` while this worker holds the lease — same guard as
   * `complete`, so a stale writer never overwrites the report. Written
   * BEFORE the terminal CAS: a QA `fail` is then transitioned through
   * `fail` to terminal `failed` (I-24: never `completed`).
   * False when the lease is no longer ours (caller aborts).
   */
  recordQa(
    jobId: string,
    workerId: string,
    qaOutcome: "pass" | "pass_with_warnings" | "fail",
    qaReport: unknown,
    now: Date,
  ): Promise<boolean>;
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
