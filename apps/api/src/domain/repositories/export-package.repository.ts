/**
 * B4 — persistence boundary for export packages (FR-017).
 *
 * Ownership is never stored on the row: callers resolve the owning project and
 * check `project.userId` first, so an export can never carry a stale owner.
 */
import type { RenderCandidate } from "@spikeclip/shared";

export const EXPORT_PACKAGE_REPOSITORY = "EXPORT_PACKAGE_REPOSITORY";

/** Closed set enforced at the application boundary. */
export const EXPORT_PACKAGE_STATUSES = ["queued", "running", "ready", "failed"] as const;
export type ExportPackageStatus = (typeof EXPORT_PACKAGE_STATUSES)[number];

export interface ExportPackageRecord {
  readonly id: string;
  readonly projectId: string;
  readonly status: ExportPackageStatus;
  /** Renders eligible for packaging when the export was created. */
  readonly clipCount: number;
  readonly includedCount: number;
  readonly excludedCount: number;
  readonly storageKey: string | null;
  readonly bytes: number | null;
  /** Serialized `ExportManifest` — provenance for the downloaded package. */
  readonly manifestJson: unknown;
  readonly errorMessage: string | null;
  readonly attempt: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly completedAt: Date | null;
}

export type { RenderCandidate };

export interface ExportPackageRepository {
  create(data: { projectId: string; clipCount: number }): Promise<ExportPackageRecord>;
  findById(id: string): Promise<ExportPackageRecord | null>;
  /** Most recent package for a project, newest first. */
  listByProject(projectId: string, limit: number): Promise<ExportPackageRecord[]>;
  /** `queued`/`running` package for a project, if any (prevents pile-ups). */
  findActiveByProject(projectId: string): Promise<ExportPackageRecord | null>;
  update(
    id: string,
    data: Partial<{
      status: ExportPackageStatus;
      includedCount: number;
      excludedCount: number;
      storageKey: string | null;
      bytes: number | null;
      manifestJson: unknown;
      errorMessage: string | null;
      attempt: number;
      completedAt: Date | null;
    }>,
  ): Promise<ExportPackageRecord>;
  /** Every render considered for a project's package, deterministic order. */
  findRenderCandidates(projectId: string): Promise<RenderCandidate[]>;
}
