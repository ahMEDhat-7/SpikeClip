import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { STORAGE_SERVICE } from "../../storage/storage.interface";
import type { StorageService } from "../../storage/storage.interface";
import { PrismaMediaAssetRepository } from "./prisma-media-asset.repository";
import { PrismaArtifactRepository } from "./prisma-artifact.repository";
import {
  MEDIA_ASSET_REPOSITORY,
  ARTIFACT_REPOSITORY,
} from "../../../domain/repositories/edit-document.repositories";
import type { MediaAssetKind } from "../../../domain/repositories/edit-document-records";
import type { ArtifactType } from "../../../domain/repositories/edit-document-records";
import { PersistenceError } from "../../../domain/errors/persistence-error";

/**
 * Staged media write flow (EDIT-DOCUMENT.md §7.3, PROP-10 term 4).
 *
 * Object storage and the relational DB cannot share one ordinary atomic
 * transaction. The flow:
 *   1. Stage the object under a server-generated temporary key.
 *   2. DB transaction: insert MediaAsset + Artifact (+ link RenderJob).
 *   3. Compensate on failed persistence: delete the staged object. We never
 *      leave a DB row referencing a missing object, and never leave an
 *      orphaned object referenced by a terminal job.
 *
 * We explicitly do NOT claim the DB transaction makes the upload atomic.
 *
 * Dedupe: `MediaAsset.sha256 + bytes + kind` (row-level; no full byte
 * comparison performed, D4).
 */
export interface StagedMediaOutcome {
  mediaAssetId: string;
  storageKey: string;
  artifactId: string | null;
  /** True when an existing dedupe match was returned instead of uploading. */
  reusedExisting: boolean;
}

export interface StageAndCommitArgs {
  content: Buffer;
  contentType: string;
  sha256: string;
  /** Byte count as ByteCountString (decimal string). */
  bytes: string;
  kind: MediaAssetKind;
  projectId?: string | null;
  createdBy?: string | null;
  /** Optional artifact recorded in the same transaction. */
  artifact?: {
    type: ArtifactType;
    version: number;
    hash: string;
    payload?: unknown;
  };
  /**
   * Optional render job to link `RenderJob.artifactId`. The link is a
   * compare-and-set on `artifactId IS NULL` (§11.2): a second completion
   * attempt can never attach a second artifact to one job — the whole
   * transaction rolls back and the staged object is compensated.
   */
  linkJobId?: string;
  /**
   * Optional server-resolved object key (M1-08, §9.3 immutable output key
   * from `buildOutputKey`). When absent a `staged/{kind}/{uuid}` key is
   * generated (§7.3 temporary key). Callers must only pass keys built
   * from validated segments (CP-35).
   */
  storageKey?: string;
}

@Injectable()
export class StagedMediaAssetService {
  private readonly logger = new Logger(StagedMediaAssetService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    @Inject(MEDIA_ASSET_REPOSITORY) private readonly mediaAssets: PrismaMediaAssetRepository,
    @Inject(ARTIFACT_REPOSITORY) private readonly artifacts: PrismaArtifactRepository,
  ) {}

  async stageAndCommit(args: StageAndCommitArgs): Promise<StagedMediaOutcome> {
    const expectedBytes = BigInt(args.bytes);
    if (BigInt(Buffer.byteLength(args.content)) !== expectedBytes) {
      throw new PersistenceError(
        "EDIT_DOCUMENT_INVALID",
        `Content byte length does not match declared bytes (${args.bytes})`,
      );
    }

    // 0a. Pre-flight: a RenderJob link target must exist BEFORE we spend an
    //     object-storage upload. A failed link then fails before any side
    //     effect (compensation is still the backstop for tx failures).
    if (args.linkJobId !== undefined) {
      const job = await this.prisma.renderJob.findUnique({
        where: { id: args.linkJobId },
        select: { id: true },
      });
      if (job === null) {
        throw new PersistenceError("RESOURCE_NOT_FOUND", "Referenced render job not found");
      }
    }

    // 0b. Dedupe first: same content already persisted → reuse the existing
    //    record without uploading again (D4: trusts sha256 + byte length +
    //    recorded probe metadata). When an artifact/link was requested the
    //    rows are still created — against the EXISTING asset — so a
    //    dedupe-hit job also ends up with exactly one artifact and one
    //    CAS-protected job link (no new object, so no compensation risk).
    const existing = await this.mediaAssets.findDedupe(args.sha256, args.bytes, args.kind);
    if (existing !== null && (args.artifact === undefined && args.linkJobId === undefined)) {
      return {
        mediaAssetId: existing.id,
        storageKey: existing.storageKey,
        artifactId: null,
        reusedExisting: true,
      };
    }
    if (existing !== null) {
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          let artifactId: string | null = null;
          if (args.artifact !== undefined) {
            const artifact = await tx.artifact.create({
              data: {
                projectId: args.projectId ?? null,
                type: args.artifact.type,
                version: args.artifact.version,
                hash: args.artifact.hash,
                payload:
                  args.artifact.payload === undefined
                    ? undefined
                    : args.artifact.payload === null
                      ? Prisma.JsonNull
                      : (args.artifact.payload as Prisma.InputJsonValue),
                mediaAssetId: existing.id,
              },
            });
            artifactId = artifact.id;
            if (args.linkJobId !== undefined) {
              const linked = await tx.renderJob.updateMany({
                where: { id: args.linkJobId, artifactId: null },
                data: { artifactId: artifact.id },
              });
              if (linked.count !== 1) {
                throw new PersistenceError(
                  "RENDER_JOB_DEDUPE_CONFLICT",
                  "Render job already has an artifact attached",
                );
              }
            }
          }
          return { mediaAssetId: existing.id, storageKey: existing.storageKey, artifactId };
        });
        return { ...result, reusedExisting: true };
      } catch (e) {
        // No object was staged in this branch — nothing to compensate.
        if (e instanceof PersistenceError) throw e;
        throw new PersistenceError("PERSISTENCE_INTERNAL", "Failed to commit dedupe artifact row", {
          cause: e instanceof Error ? e.name : "unknown",
        });
      }
    }

    // 1. Stage under a server-generated key: the caller's validated §9.3
    //    output key, or a `staged/{kind}/{uuid}` temporary key (§7.3).
    const stagedKey = args.storageKey ?? `staged/${args.kind}/${randomUUID()}`;
    try {
      await this.storage.upload(args.content, stagedKey, args.contentType);
    } catch (e) {
      throw new PersistenceError(
        "PERSISTENCE_INTERNAL",
        "Failed to stage media in object storage",
        { cause: e instanceof Error ? e.name : "unknown" },
      );
    }

    // 2. DB transaction: MediaAsset + Artifact (+ RenderJob link).
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const mediaAsset = await tx.mediaAsset.create({
          data: {
            projectId: args.projectId ?? null,
            kind: args.kind,
            // bucket is fixed by the storage driver; the repository maps to
            // its configured bucket. We persist it opaque via storage service.
            bucket: this.bucketName(),
            storageKey: stagedKey,
            sha256: args.sha256,
            bytes: expectedBytes,
            contentType: args.contentType,
            createdBy: args.createdBy ?? null,
          },
        });

        let artifactId: string | null = null;
        if (args.artifact !== undefined) {
          const artifact = await tx.artifact.create({
            data: {
              projectId: args.projectId ?? null,
              type: args.artifact.type,
              version: args.artifact.version,
              hash: args.artifact.hash,
              payload: args.artifact.payload === undefined ? undefined : (args.artifact.payload === null ? Prisma.JsonNull : (args.artifact.payload as Prisma.InputJsonValue)),
              mediaAssetId: mediaAsset.id,
            },
          });
          artifactId = artifact.id;

          if (args.linkJobId !== undefined) {
            // CAS on `artifactId IS NULL` (§11.2): exactly one completion
            // attempt may attach an artifact. A lost CAS rolls the whole
            // transaction back (no partial rows) and the outer catch
            // compensates the staged object.
            const linked = await tx.renderJob.updateMany({
              where: { id: args.linkJobId, artifactId: null },
              data: { artifactId: artifact.id },
            });
            if (linked.count !== 1) {
              throw new PersistenceError(
                "RENDER_JOB_DEDUPE_CONFLICT",
                "Render job already has an artifact attached",
              );
            }
          }
        }
        return { mediaAssetId: mediaAsset.id, storageKey: mediaAsset.storageKey, artifactId };
      });
      return { ...result, reusedExisting: false };
    } catch (e) {
      // 3. Compensation: delete the staged object; never leave an orphan.
      await this.compensateDelete(stagedKey);
      if (e instanceof PersistenceError) throw e;
      if (e instanceof Error && e.name === "PrismaClientKnownRequestError") {
        // FK violation (e.g. linkJobId missing) — surface a clean code.
        throw new PersistenceError("PERSISTENCE_INTERNAL", "Failed to commit media asset row");
      }
      throw new PersistenceError("PERSISTENCE_INTERNAL", "Failed to commit media asset row", {
        cause: e instanceof Error ? e.name : "unknown",
      });
    }
  }

  /** Best-effort staged-object removal; a failure is logged, not thrown. */
  private async compensateDelete(stagedKey: string): Promise<void> {
    try {
      await this.storage.delete(stagedKey);
      this.logger.warn(`Compensated staged object delete: ${stagedKey}`);
    } catch (e) {
      // Never mask the original persistence error with a compensation error.
      this.logger.error(
        `Compensation delete failed for staged object ${stagedKey}: ${(e as Error).message}`,
      );
    }
  }

  private bucketName(): string {
    return process.env.MINIO_BUCKET || "spikeclips-clips";
  }
}
