import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import {
  type MediaAssetRepository,
} from "../../../domain/repositories/edit-document.repositories";
import {
  MEDIA_ASSET_KINDS,
  type MediaAssetDto,
  type MediaAssetKind,
  type MediaAssetRecord,
} from "../../../domain/repositories/edit-document-records";
import { PersistenceError, type PersistenceErrorCode } from "../../../domain/errors/persistence-error";
import { ResourceNotFoundError, verifyProjectTenant } from "./ownership";

/**
 * Map raw driver outcomes into the closed persistence taxonomy (H-10).
 *
 * A RESTRICT FK violation (verified in TEST-PERSIST-RESTRICT) arrives as
 * `PrismaClientUnknownRequestError` carrying the raw constraint name — it
 * must NEVER reach a controller. Callers pass a mapping fallback.
 */
function mapError(
  e: unknown,
  fallback: (e: unknown) => PersistenceError,
  restrictCode: PersistenceErrorCode = "PERSISTENCE_INTERNAL",
): PersistenceError {
  if (e instanceof PersistenceError) return e;
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
    return new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
  }
  if (
    e instanceof Prisma.PrismaClientUnknownRequestError &&
    e.message.includes("RESTRICT") &&
    e.message.includes("foreign key")
  ) {
    return new PersistenceError(restrictCode, "Referenced rows prevent this operation");
  }
  return fallback(e);
}

const toDto = (r: MediaAssetRecord): MediaAssetDto => ({
  id: r.id,
  kind: r.kind,
  sha256: r.sha256,
  bytes: r.bytes,
  contentType: r.contentType,
  probeSummary: r.probeJson,
  createdAt: r.createdAt,
});

@Injectable()
export class PrismaMediaAssetRepository implements MediaAssetRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByAssetId(assetId: string, tenantUserId: string): Promise<MediaAssetDto | null> {
    const record = await this.findRecordById(assetId, tenantUserId);
    return record === null ? null : toDto(record);
  }

  async findRecordById(assetId: string, tenantUserId: string): Promise<MediaAssetRecord | null> {
    const row = await this.prisma.mediaAsset.findUnique({ where: { id: assetId } });
    if (row === null) return null;
    // MEDIA-ASSET-01 (authz): `projectId` is index-only with no FK. It is
    // never the authorization source — verify it through Project → User.
    // Cross-tenant reads are indistinguishable from "not found" (no leak).
    try {
      await verifyProjectTenant(this.prisma, row.projectId, tenantUserId);
    } catch (e) {
      if (e instanceof ResourceNotFoundError) return null;
      throw e;
    }
    return this.toRecord(row);
  }

  async create(data: {
    projectId?: string | null;
    kind: MediaAssetKind;
    bucket: string;
    storageKey: string;
    sha256: string;
    bytes: string; // ByteCountString
    contentType: string;
    probeJson?: unknown;
    createdBy?: string | null;
  }): Promise<MediaAssetRecord> {
    if (!MEDIA_ASSET_KINDS.includes(data.kind)) {
      throw new PersistenceError(
        "EDIT_DOCUMENT_INVALID",
        `Invalid media asset kind: ${String(data.kind)}`,
      );
    }
    try {
      const row = await this.prisma.mediaAsset.create({
        data: {
          projectId: data.projectId ?? null,
          kind: data.kind,
          bucket: data.bucket,
          storageKey: data.storageKey,
          sha256: data.sha256,
          // ByteCountString → BigInt at the persistence boundary (TECH-04).
          bytes: BigInt(data.bytes),
          contentType: data.contentType,
          probeJson: (data.probeJson ?? undefined) as Prisma.InputJsonValue | undefined,
          createdBy: data.createdBy ?? null,
        },
      });
      return this.toRecord(row);
    } catch (e) {
      throw mapError(
        e,
        () => new PersistenceError("PERSISTENCE_INTERNAL", "Failed to create media asset"),
      );
    }
  }

  async findDedupe(
    sha256: string,
    bytes: string,
    kind: MediaAssetKind,
  ): Promise<MediaAssetRecord | null> {
    const row = await this.prisma.mediaAsset.findFirst({
      where: { sha256, bytes: BigInt(bytes), kind },
    });
    return row === null ? null : this.toRecord(row);
  }

  /**
   * Worker-context read (M1-08): the render worker materializes the
   * document's `source.assetId` before compilation. No tenant parameter
   * on purpose — the render job was created tenant-scoped against the
   * same clip, and this path is unreachable from any controller.
   */
  async findInternalById(assetId: string): Promise<MediaAssetRecord | null> {
    try {
      const row = await this.prisma.mediaAsset.findUnique({ where: { id: assetId } });
      return row === null ? null : this.toRecord(row);
    } catch (e) {
      throw mapError(e, () => new PersistenceError("PERSISTENCE_INTERNAL", "Failed to read media asset"));
    }
  }

  async deleteById(assetId: string): Promise<void> {
    try {
      await this.prisma.mediaAsset.delete({ where: { id: assetId } });
    } catch (e) {
      // An artifact referencing this asset is a RESTRICT violation: keep
      // the asset (it is referenced), never leak the raw FK name.
      throw mapError(
        e,
        () => new PersistenceError("PERSISTENCE_INTERNAL", "Failed to delete media asset"),
        "EDIT_HISTORY_REQUIRES_RETENTION",
      );
    }
  }

  private toRecord(r: {
    id: string;
    projectId: string | null;
    kind: string;
    bucket: string;
    storageKey: string;
    sha256: string;
    bytes: bigint;
    contentType: string;
    probeJson: Prisma.JsonValue | null;
    createdBy: string | null;
    createdAt: Date;
  }): MediaAssetRecord {
    return {
      id: r.id,
      projectId: r.projectId,
      kind: r.kind as MediaAssetKind,
      bucket: r.bucket,
      storageKey: r.storageKey,
      sha256: r.sha256,
      // BigInt → ByteCountString: never a JSON number (TECH-04).
      bytes: r.bytes.toString(),
      contentType: r.contentType,
      probeJson: r.probeJson,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
    };
  }
}
