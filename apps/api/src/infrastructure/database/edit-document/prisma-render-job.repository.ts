import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import {
  type RenderJobRepository,
} from "../../../domain/repositories/edit-document.repositories";
import {
  type RenderJobDto,
  type RenderJobRecord,
} from "../../../domain/repositories/edit-document-records";
import { PersistenceError, sanitizeErrorMessage } from "../../../domain/errors/persistence-error";
import { verifyClipTenant } from "./ownership";

const toDto = (r: RenderJobRecord): RenderJobDto => ({
  id: r.id,
  status: r.status,
  progress: r.progress,
  profileId: r.profileId,
  profileVersion: r.profileVersion,
  profileHash: r.profileHash,
  qaOutcome: r.qaOutcome,
  errorCode: r.errorCode,
  // sanitized + capped at the boundary (H-10): never raw stderr/storage keys.
  errorMessage: r.errorMessage === null ? null : sanitizeErrorMessage(r.errorMessage),
  createdAt: r.createdAt,
  startedAt: r.startedAt,
  completedAt: r.completedAt,
});

@Injectable()
export class PrismaRenderJobRepository implements RenderJobRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Parameters<RenderJobRepository["create"]>[0]): Promise<RenderJobRecord> {
    const clip = await this.prisma.generatedClip.findUnique({
      where: { id: data.clipId },
      select: { id: true, project: { select: { userId: true } } },
    });
    // RENDER-JOB-01 (authz): cross-tenant clip write → 404.
    verifyClipTenant(clip, data.tenantUserId);

    // The referenced revision must exist and belong to this clip (Restrict FK
    // backstops; we surface a clean code instead of a raw FK error).
    const revision = await this.prisma.editRevision.findFirst({
      where: { id: data.editRevisionId, clipId: data.clipId },
      select: { id: true },
    });
    if (revision === null) {
      throw new PersistenceError("RESOURCE_NOT_FOUND", "Referenced edit revision not found for this clip");
    }

    // DEDUPE: an existing job with this dedupeKey is returned, not re-created
    // (recovery/idempotency for duplicate queue delivery, M1-05 row 12).
    try {
      const existing = await this.prisma.renderJob.findUnique({ where: { dedupeKey: data.dedupeKey } });
      if (existing !== null) return this.toRecord(existing);

      const row = await this.prisma.renderJob.create({
        data: {
          clipId: data.clipId,
          editRevisionId: data.editRevisionId,
          dedupeKey: data.dedupeKey,
          rendererVersion: data.rendererVersion,
          profileId: data.profileId,
          profileVersion: data.profileVersion,
          profileHash: data.profileHash,
        },
      });
      return this.toRecord(row);
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async findByJobId(jobId: string, tenantUserId: string): Promise<RenderJobDto | null> {
    const record = await this.findRecordById(jobId, tenantUserId);
    return record === null ? null : toDto(record);
  }

  async findRecordById(jobId: string, tenantUserId: string): Promise<RenderJobRecord | null> {
    const row = await this.prisma.renderJob.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        clipId: true,
        editRevisionId: true,
        artifactId: true,
        dedupeKey: true,
        rendererVersion: true,
        profileId: true,
        profileVersion: true,
        profileHash: true,
        status: true,
        progress: true,
        attempt: true,
        maxAttempts: true,
        lockedBy: true,
        leaseExpiresAt: true,
        heartbeatAt: true,
        cancelRequestedAt: true,
        qaOutcome: true,
        qaReport: true,
        qaCheckedAt: true,
        errorCode: true,
        errorMessage: true,
        bullJobId: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        clip: { select: { id: true, project: { select: { userId: true } } } },
      },
    });
    if (row === null) return null;
    // Cross-tenant read → indistinguishable from "not found" (null, no leak).
    if (row.clip.project.userId !== tenantUserId) return null;
    const { clip, ...rest } = row;
    void clip;
    return this.toRecord(rest as never);
  }

  async findByClip(clipId: string, tenantUserId: string): Promise<RenderJobRecord[]> {
    const clip = await this.prisma.generatedClip.findUnique({
      where: { id: clipId },
      select: { id: true, project: { select: { userId: true } } },
    });
    if (clip === null || clip.project.userId !== tenantUserId) {
      throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    }
    const rows = await this.prisma.renderJob.findMany({
      where: { clipId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => this.toRecord(r));
  }

  private mapError(e: unknown): PersistenceError {
    if (e instanceof PersistenceError) return e;
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2002") {
        return new PersistenceError("RENDER_JOB_DEDUPE_CONFLICT", "Render job already exists for this dedupe key");
      }
      if (e.code === "P2003" || e.code === "P2025") {
        return new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
      }
    }
    return new PersistenceError("PERSISTENCE_INTERNAL", "Failed to write render job");
  }

  private toRecord(r: {
    id: string;
    clipId: string;
    editRevisionId: string;
    artifactId: string | null;
    dedupeKey: string;
    rendererVersion: string;
    profileId: string;
    profileVersion: number;
    profileHash: string;
    status: string;
    progress: number | null;
    attempt: number;
    maxAttempts: number;
    lockedBy: string | null;
    leaseExpiresAt: Date | null;
    heartbeatAt: Date | null;
    cancelRequestedAt: Date | null;
    qaOutcome: string | null;
    qaReport: Prisma.JsonValue | null;
    qaCheckedAt: Date | null;
    errorCode: string | null;
    errorMessage: string | null;
    bullJobId: string | null;
    createdAt: Date;
    startedAt: Date | null;
    completedAt: Date | null;
  }): RenderJobRecord {
    return {
      id: r.id,
      clipId: r.clipId,
      editRevisionId: r.editRevisionId,
      artifactId: r.artifactId,
      dedupeKey: r.dedupeKey,
      rendererVersion: r.rendererVersion,
      profileId: r.profileId,
      profileVersion: r.profileVersion,
      profileHash: r.profileHash,
      status: r.status as RenderJobRecord["status"],
      progress: r.progress,
      attempt: r.attempt,
      maxAttempts: r.maxAttempts,
      lockedBy: r.lockedBy,
      leaseExpiresAt: r.leaseExpiresAt,
      heartbeatAt: r.heartbeatAt,
      cancelRequestedAt: r.cancelRequestedAt,
      qaOutcome: r.qaOutcome,
      qaReport: r.qaReport,
      qaCheckedAt: r.qaCheckedAt,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      bullJobId: r.bullJobId,
      createdAt: r.createdAt,
      startedAt: r.startedAt,
      completedAt: r.completedAt,
    };
  }
}
