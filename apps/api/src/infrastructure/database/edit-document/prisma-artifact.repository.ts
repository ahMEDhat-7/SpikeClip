import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import {
  type ArtifactRepository,
} from "../../../domain/repositories/edit-document.repositories";
import {
  ARTIFACT_TYPES,
  type ArtifactDto,
  type ArtifactRecord,
  type ArtifactType,
} from "../../../domain/repositories/edit-document-records";
import { PersistenceError } from "../../../domain/errors/persistence-error";
import { ResourceNotFoundError, verifyProjectTenant, verifyClipTenant } from "./ownership";

const toDto = (r: ArtifactRecord): ArtifactDto => ({
  id: r.id,
  type: r.type,
  version: r.version,
  artifactHash: r.hash,
  mediaAssetId: r.mediaAssetId,
  createdAt: r.createdAt,
});

@Injectable()
export class PrismaArtifactRepository implements ArtifactRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByArtifactId(artifactId: string, tenantUserId: string): Promise<ArtifactDto | null> {
    const record = await this.findRecordById(artifactId, tenantUserId);
    return record === null ? null : toDto(record);
  }

  async findRecordById(artifactId: string, tenantUserId: string): Promise<ArtifactRecord | null> {
    const row = await this.prisma.artifact.findUnique({ where: { id: artifactId } });
    if (row === null) return null;
    // ARTIFACT-01 (authz): `projectId` is index-only; re-verify via Project→User.
    try {
      await verifyProjectTenant(this.prisma, row.projectId, tenantUserId);
    } catch (e) {
      if (e instanceof ResourceNotFoundError) return null;
      throw e;
    }
    return this.toRecord(row);
  }

  async findByRenderJob(jobId: string, tenantUserId: string): Promise<ArtifactRecord | null> {
    const job = await this.prisma.renderJob.findUnique({
      where: { id: jobId },
      select: { id: true, artifactId: true, clip: { select: { id: true, project: { select: { userId: true } } } } },
    });
    if (job === null) throw new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
    verifyClipTenant(job.clip, tenantUserId);
    if (job.artifactId === null) return null;
    const row = await this.prisma.artifact.findUnique({ where: { id: job.artifactId } });
    return row === null ? null : this.toRecord(row);
  }

  async create(data: {
    projectId?: string | null;
    type: ArtifactType;
    version: number;
    hash: string;
    payload?: unknown;
    mediaAssetId?: string | null;
    stageExecutionId?: string | null;
  }): Promise<ArtifactRecord> {
    if (!ARTIFACT_TYPES.includes(data.type)) {
      throw new PersistenceError("EDIT_DOCUMENT_INVALID", `Invalid artifact type: ${String(data.type)}`);
    }
    try {
      const row = await this.prisma.artifact.create({
        data: {
          projectId: data.projectId ?? null,
          type: data.type,
          version: data.version,
          hash: data.hash,
          payload: data.payload === undefined
            ? undefined
            : data.payload === null
              ? Prisma.JsonNull
              : (data.payload as Prisma.InputJsonValue),
          mediaAssetId: data.mediaAssetId ?? null,
          stageExecutionId: data.stageExecutionId ?? null,
        },
      });
      return this.toRecord(row);
    } catch (e) {
      if (e instanceof PersistenceError) throw e;
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
        // FK Restrict: mediaAssetId points at nothing.
        throw new PersistenceError("SOURCE_MEDIA_UNAVAILABLE", "Referenced media asset does not exist");
      }
      throw new PersistenceError("PERSISTENCE_INTERNAL", "Failed to create artifact");
    }
  }

  async deleteById(artifactId: string): Promise<void> {
    try {
      await this.prisma.artifact.delete({ where: { id: artifactId } });
    } catch (e) {
      throw this.mapError(e);
    }
  }

  private mapError(e: unknown): PersistenceError {
    if (e instanceof PersistenceError) return e;
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2025") return new PersistenceError("RESOURCE_NOT_FOUND", "Resource not found");
      if (e.code === "P2003") {
        return new PersistenceError("PERSISTENCE_INTERNAL", "Artifact is referenced elsewhere");
      }
      if (e.message.includes("foreign key")) {
        // Referenced by a RenderJob (Restrict is not set on Artifact from
        // RenderJob; SetNull applies to RenderJob→Artifact, so this path is
        // the artifact being referenced by RenderJob.artifactId — deleting
        // it would be invalid only if a constraint existed).
        return new PersistenceError("PERSISTENCE_INTERNAL", "Artifact is referenced by a render job");
      }
    }
    return new PersistenceError("PERSISTENCE_INTERNAL", "Failed to delete artifact");
  }

  private toRecord(r: {
    id: string;
    projectId: string | null;
    type: string;
    version: number;
    hash: string;
    payload: Prisma.JsonValue | null;
    mediaAssetId: string | null;
    stageExecutionId: string | null;
    createdAt: Date;
  }): ArtifactRecord {
    return {
      id: r.id,
      projectId: r.projectId,
      type: r.type as ArtifactType,
      version: r.version,
      hash: r.hash,
      payload: r.payload,
      mediaAssetId: r.mediaAssetId,
      stageExecutionId: r.stageExecutionId,
      createdAt: r.createdAt,
    };
  }
}
