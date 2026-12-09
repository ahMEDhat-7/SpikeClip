/**
 * M1-05 persistence records and public DTOs (EDIT-DOCUMENT.md §7.2).
 *
 * The *Record* shapes mirror the full Prisma rows — including `bucket` /
 * `storageKey` / `payload` — and are the API's internal working types.
 * The *Dto* shapes never contain storage internals and are the only types
 * a controller may return (H-02 closed by this split).
 *
 * `bytes` is a `ByteCountString` (decimal string) in both, never a JSON
 * number (TECH-04).
 */

// ──────────────────────────────────────────────────────────────────────────
// MEDIA ASSET
// ──────────────────────────────────────────────────────────────────────────

export const MEDIA_ASSET_KINDS = ["source", "render", "proxy", "audio", "thumbnail"] as const;
export type MediaAssetKind = (typeof MEDIA_ASSET_KINDS)[number];

/** Internal full row. CONTAINS bucket/storageKey — never returned to clients. */
export interface MediaAssetRecord {
  id: string;
  projectId: string | null;
  kind: MediaAssetKind;
  bucket: string;
  storageKey: string;
  sha256: string;
  bytes: string; // ByteCountString
  contentType: string;
  probeJson: unknown;
  createdBy: string | null;
  createdAt: Date;
}

/** Public projection — no bucket/storageKey. */
export interface MediaAssetDto {
  id: string;
  kind: MediaAssetKind;
  sha256: string;
  bytes: string; // ByteCountString
  contentType: string;
  probeSummary: unknown;
  createdAt: Date;
}

// ──────────────────────────────────────────────────────────────────────────
// ARTIFACT
// ──────────────────────────────────────────────────────────────────────────

export const ARTIFACT_TYPES = ["render"] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/** Internal full row. Contains `payload` — never returned to clients. */
export interface ArtifactRecord {
  id: string;
  projectId: string | null;
  type: ArtifactType;
  version: number;
  hash: string;
  payload: unknown;
  mediaAssetId: string | null;
  stageExecutionId: string | null;
  createdAt: Date;
}

/** Public projection — no payload. */
export interface ArtifactDto {
  id: string;
  type: ArtifactType;
  version: number;
  artifactHash: string;
  mediaAssetId: string | null;
  createdAt: Date;
}

// ──────────────────────────────────────────────────────────────────────────
// EDIT REVISION
// ──────────────────────────────────────────────────────────────────────────

export interface EditRevisionRecord {
  id: string;
  clipId: string;
  revision: number;
  hash: string;
  document: unknown;
  idempotencyKey: string | null;
  createdBy: string | null;
  createdAt: Date;
}

// ──────────────────────────────────────────────────────────────────────────
// RENDER JOB
// ──────────────────────────────────────────────────────────────────────────

/**
 * EDIT-DOCUMENT.md §11.1 state machine (authoritative). `cancelling` is
 * NOT a status — it is derived from `cancelRequestedAt != null` while
 * `running` (X-02).
 */
export const RENDER_JOB_STATUSES = [
  "queued",
  "running",
  "completed",
  "completed_with_warnings",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type RenderJobStatus = (typeof RENDER_JOB_STATUSES)[number];

/**
 * §14.1 persisted worker error enum — a CLOSED set, separate from the
 * public API `code` set (mapped per §9.4 at the edge, never returned
 * verbatim). `INTERRUPTED_LEASE_EXPIRED` is set only by the lease-loss
 * path (§11.3).
 */
export const RENDER_JOB_ERROR_CODES = [
  "ASSET_MISSING",
  "PROFILE_MISMATCH",
  "CROP_ASPECT_MISMATCH",
  "UNSUPPORTED_FEATURE",
  "EXEC_FAILED",
  "TIMEOUT",
  "INTERRUPTED_LEASE_EXPIRED",
  "INTERNAL",
] as const;
export type RenderJobErrorCode = (typeof RENDER_JOB_ERROR_CODES)[number];

/** Internal full row. Contains lockedBy/error — never returned to clients. */
export interface RenderJobRecord {
  id: string;
  clipId: string;
  editRevisionId: string;
  artifactId: string | null;
  dedupeKey: string;
  rendererVersion: string;
  profileId: string;
  profileVersion: number;
  profileHash: string;
  status: RenderJobStatus;
  progress: number | null;
  attempt: number;
  maxAttempts: number;
  lockedBy: string | null;
  leaseExpiresAt: Date | null;
  heartbeatAt: Date | null;
  cancelRequestedAt: Date | null;
  qaOutcome: string | null;
  qaReport: unknown;
  qaCheckedAt: Date | null;
  errorCode: string | null;
  errorMessage: string | null;
  bullJobId: string | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

/** Public projection — no lockedBy/lease/raw error internals. */
export interface RenderJobDto {
  id: string;
  status: RenderJobStatus;
  progress: number | null; // null = indeterminate (I-11)
  profileId: string;
  profileVersion: number;
  profileHash: string;
  qaOutcome: string | null;
  errorCode: string | null;
  errorMessage: string | null; // sanitized, capped
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

// ──────────────────────────────────────────────────────────────────────────
// USAGE EVENT
// ──────────────────────────────────────────────────────────────────────────

export const USAGE_EVENT_KINDS = [
  "render.cpuMs",
  "render.wallMs",
  "storage.bytes",
  "download.bytes",
  "provider.tokens",
] as const;
export type UsageEventKind = (typeof USAGE_EVENT_KINDS)[number];

export interface UsageEventRecord {
  id: string;
  clipId: string | null;
  renderJobId: string | null;
  kind: UsageEventKind;
  bytes: string | null; // ByteCountString
  durationMs: number | null;
  createdAt: Date;
}
