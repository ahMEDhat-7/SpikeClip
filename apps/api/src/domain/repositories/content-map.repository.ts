/**
 * B3 — read side of the ContentMap for discovery.
 *
 * Discovery only needs the latest transcript version for a source; the
 * repository interface keeps the application layer free of Prisma types.
 */
export const CONTENT_MAP_REPOSITORY = "CONTENT_MAP_REPOSITORY";

export interface ContentMapRecord {
  readonly id: string;
  readonly projectId: string;
  readonly projectSourceId: string;
  readonly version: number;
  readonly provider: string;
  readonly model: string;
  readonly language: string | null;
  /** `TranscriptionResultSchema` payload as stored (validated on write). */
  readonly segments: unknown;
  readonly provenanceJson: unknown;
  readonly createdAt: Date;
}

export interface ContentMapRepository {
  /** Latest version for a source, or `null` when it was never transcribed. */
  findLatestBySource(sourceId: string): Promise<ContentMapRecord | null>;
}
