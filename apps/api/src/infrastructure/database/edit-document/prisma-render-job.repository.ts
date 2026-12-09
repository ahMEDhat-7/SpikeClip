import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import {
  type RenderJobRepository,
} from "../../../domain/repositories/edit-document.repositories";
import {
  type RenderJobDto,
  type RenderJobRecord,
  type RenderJobErrorCode,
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

  // ── Worker lifecycle (M1-08) ─────────────────────────────────────────────
  // Internal-only: no tenant join (the worker is trusted server code and
  // receives the job id from the queue payload).

  private static readonly WORKER_SELECT = {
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
  } as const;

  async findForWorker(jobId: string): Promise<RenderJobRecord | null> {
    try {
      const row = await this.prisma.renderJob.findUnique({
        where: { id: jobId },
        select: PrismaRenderJobRepository.WORKER_SELECT,
      });
      return row === null ? null : this.toRecord(row);
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async claim(jobId: string, workerId: string, now: Date, leaseTtlMs: number): Promise<RenderJobRecord | null> {
    try {
      for (let hop = 0; hop < 2; hop += 1) {
        const row = await this.prisma.renderJob.findUnique({
          where: { id: jobId },
          select: PrismaRenderJobRepository.WORKER_SELECT,
        });
        if (row === null) return null;
        if (row.status === "queued") {
          // queued → running CAS. Conditions pin the observed row so a
          // concurrent claim/reclaim can never both win (§11.3).
          const leaseExpiresAt = new Date(now.getTime() + leaseTtlMs);
          const won = await this.prisma.renderJob.updateMany({
            where: { id: jobId, status: "queued", attempt: row.attempt, leaseExpiresAt: row.leaseExpiresAt },
            data: {
              status: "running",
              lockedBy: workerId,
              leaseExpiresAt,
              heartbeatAt: now,
              startedAt: now,
              progress: null,
              errorCode: null,
              errorMessage: null,
            },
          });
          if (won.count === 1) {
            return this.findForWorker(jobId);
          }
          continue; // lost the race — re-read once
        }
        if (row.status === "running") {
          if (row.leaseExpiresAt !== null && row.leaseExpiresAt > now) {
            return null; // live lease held by another worker
          }
          const base = { id: jobId, status: "running" as const, attempt: row.attempt, leaseExpiresAt: row.leaseExpiresAt };
          if (row.attempt < row.maxAttempts) {
            // Expired lease, attempts remain: the row returns to `queued`
            // with attempt + 1 — CAS ensures exactly one reclaimer wins.
            const won = await this.prisma.renderJob.updateMany({
              where: base,
              data: {
                status: "queued",
                attempt: { increment: 1 },
                lockedBy: null,
                leaseExpiresAt: null,
                heartbeatAt: null,
                progress: null,
              },
            });
            if (won.count === 1) {
              hop = -1; // loop again to claim the freshly queued row
              continue;
            }
            return null; // another reclaimer won (reclaimed exactly once)
          }
          // No attempt remaining → terminal interrupted (§11.3, D8).
          const won = await this.prisma.renderJob.updateMany({
            where: base,
            data: {
              status: "interrupted",
              errorCode: "INTERRUPTED_LEASE_EXPIRED",
              errorMessage: "Render lease expired with no attempt remaining",
              lockedBy: null,
              leaseExpiresAt: null,
              heartbeatAt: null,
              completedAt: now,
            },
          });
          void won;
          return null;
        }
        return null; // terminal (completed/failed/cancelled/interrupted)
      }
      return null;
    } catch (e) {
      throw this.mapError(e);
    }
  }

  /**
   * Worker-context join (M1-08, §9.3): the owning clip's project id.
   * A live job's clip can never be deleted (Restrict FK), so null is a
   * fail-closed anomaly, not an expected path.
   */
  async findProjectIdForWorker(clipId: string): Promise<string | null> {
    try {
      const clip = await this.prisma.generatedClip.findUnique({
        where: { id: clipId },
        select: { project: { select: { id: true } } },
      });
      return clip?.project?.id ?? null;
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async heartbeat(jobId: string, workerId: string, now: Date, leaseTtlMs: number): Promise<boolean> {
    try {
      const won = await this.prisma.renderJob.updateMany({
        where: { id: jobId, status: "running", lockedBy: workerId },
        data: { heartbeatAt: now, leaseExpiresAt: new Date(now.getTime() + leaseTtlMs) },
      });
      return won.count === 1;
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async updateProgress(jobId: string, workerId: string, progress: number): Promise<boolean> {
    if (!Number.isInteger(progress) || progress < 0 || progress > 100) return false;
    try {
      const won = await this.prisma.renderJob.updateMany({
        where: {
          id: jobId,
          status: "running",
          lockedBy: workerId,
          OR: [{ progress: null }, { progress: { lt: progress } }],
        },
        data: { progress },
      });
      return won.count === 1;
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async requestCancel(jobId: string, now: Date): Promise<RenderJobRecord | null> {
    try {
      const row = await this.prisma.renderJob.findUnique({
        where: { id: jobId },
        select: PrismaRenderJobRepository.WORKER_SELECT,
      });
      if (row === null) return null;
      if (row.status === "queued" && row.cancelRequestedAt === null) {
        // §11.3: a queued job cancels immediately, no worker involvement.
        await this.prisma.renderJob.updateMany({
          where: { id: jobId, status: "queued" },
          data: {
            status: "cancelled",
            cancelRequestedAt: now,
            completedAt: now,
            lockedBy: null,
            leaseExpiresAt: null,
          },
        });
      } else if (row.status === "running" && row.cancelRequestedAt === null) {
        // Derived `cancelling` (X-02): the running worker observes this,
        // stops the child, cleans temp files, then calls markCancelled.
        await this.prisma.renderJob.updateMany({
          where: { id: jobId, status: "running" },
          data: { cancelRequestedAt: now },
        });
      }
      return this.findForWorker(jobId);
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async markCancelled(jobId: string, workerId: string, now: Date): Promise<boolean> {
    try {
      const won = await this.prisma.renderJob.updateMany({
        where: { id: jobId, status: "running", lockedBy: workerId },
        data: {
          status: "cancelled",
          completedAt: now,
          lockedBy: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
        },
      });
      return won.count === 1;
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async fail(
    jobId: string,
    workerId: string,
    outcome: { code: RenderJobErrorCode; message: string; transient: boolean },
    now: Date,
  ): Promise<"requeued" | "failed" | null> {
    try {
      const row = await this.prisma.renderJob.findUnique({
        where: { id: jobId },
        select: PrismaRenderJobRepository.WORKER_SELECT,
      });
      if (row === null || row.status !== "running" || row.lockedBy !== workerId) return null;
      const message = sanitizeErrorMessage(outcome.message);
      const requeue = outcome.transient && row.attempt < row.maxAttempts;
      const won = await this.prisma.renderJob.updateMany({
        where: { id: jobId, status: "running", lockedBy: workerId, attempt: row.attempt },
        data: requeue
          ? {
              status: "queued",
              attempt: { increment: 1 },
              lockedBy: null,
              leaseExpiresAt: null,
              heartbeatAt: null,
              progress: null,
              errorCode: outcome.code,
              errorMessage: message,
            }
          : {
              status: "failed",
              errorCode: outcome.code,
              errorMessage: message,
              completedAt: now,
              lockedBy: null,
              leaseExpiresAt: null,
              heartbeatAt: null,
            },
      });
      if (won.count !== 1) return null;
      return requeue ? "requeued" : "failed";
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async complete(
    jobId: string,
    workerId: string,
    status: "completed" | "completed_with_warnings",
    now: Date,
  ): Promise<boolean> {
    try {
      const won = await this.prisma.renderJob.updateMany({
        where: { id: jobId, status: "running", lockedBy: workerId },
        data: {
          status,
          progress: 100,
          completedAt: now,
          lockedBy: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
        },
      });
      return won.count === 1;
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async recordQa(
    jobId: string,
    workerId: string,
    qaOutcome: "pass" | "pass_with_warnings" | "fail",
    qaReport: unknown,
    now: Date,
  ): Promise<boolean> {
    try {
      const won = await this.prisma.renderJob.updateMany({
        where: { id: jobId, status: "running", lockedBy: workerId },
        data: {
          qaOutcome,
          qaReport: qaReport as Prisma.InputJsonValue,
          qaCheckedAt: now,
        },
      });
      return won.count === 1;
    } catch (e) {
      throw this.mapError(e);
    }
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
