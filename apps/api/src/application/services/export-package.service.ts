import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { partitionRenderCandidates } from "@spikeclip/shared";
import {
  EXPORT_PACKAGE_REPOSITORY,
  type ExportPackageRecord,
  type ExportPackageRepository,
} from "../../domain/repositories/export-package.repository";
import { QUEUE_SERVICE, type QueueService } from "../../domain/services/queue";
import { ExportDownloadSigner, type ExportSignedDownload } from "../../infrastructure/auth/export-download-signer";
import { ProjectAccessService } from "./project-access.service";
import { AuditService } from "./audit.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";

/**
 * FR-017 export packages — creation, listing and download authorization.
 *
 * Long media packaging never runs in the request (AGENTS.md): `create` only
 * validates eligibility, persists a row and enqueues; the worker builds the
 * archive. Every read resolves the owning project through
 * `ProjectAccessService` (creator, or organization member with the export
 * capability), so an export id can never be probed across tenants.
 */
@Injectable()
export class ExportPackageService {
  private readonly logger = new Logger(ExportPackageService.name);

  /** Exposed so the public file route can verify signatures (same pattern as v1). */
  readonly downloadSigner: ExportDownloadSigner;

  constructor(
    @Inject(EXPORT_PACKAGE_REPOSITORY) private readonly exportRepo: ExportPackageRepository,
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    signer: ExportDownloadSigner,
  ) {
    this.downloadSigner = signer;
  }

  /** Returns the in-flight package when one exists (idempotent re-create). */
  async create(userId: string, projectId: string): Promise<ExportPackageRecord> {
    const project = await this.ownProject(userId, projectId);

    const active = await this.exportRepo.findActiveByProject(project.id);
    if (active !== null) return active;

    const candidates = await this.exportRepo.findRenderCandidates(project.id);
    const { packagable } = partitionRenderCandidates(candidates);
    if (packagable.length === 0) {
      throw new BadRequestException(
        "No validated renders are available to package yet. Render at least one clip and let it pass QA first.",
      );
    }

    // Package creation and its dispatch intent are one PostgreSQL commit.
    // A process crash can no longer leave a queued package without an outbox
    // event for the maintenance relay to deliver.
    const record = await this.prisma.$transaction(async (tx) => {
      // Serialize package creation per project. The fast-path check above is
      // only an optimization; this row lock closes the concurrent-create race.
      await tx.$queryRawUnsafe(
        'SELECT "id" FROM "Project" WHERE "id" = $1 FOR UPDATE',
        project.id,
      );
      const activeInTransaction = await tx.exportPackage.findFirst({
        where: { projectId: project.id, status: { in: ["queued", "running"] } },
        orderBy: { createdAt: "desc" },
      });
      if (activeInTransaction !== null) {
        return {
          id: activeInTransaction.id,
          projectId: activeInTransaction.projectId,
          status: activeInTransaction.status as ExportPackageRecord["status"],
          clipCount: activeInTransaction.clipCount,
          includedCount: activeInTransaction.includedCount,
          excludedCount: activeInTransaction.excludedCount,
          storageKey: activeInTransaction.storageKey,
          bytes: activeInTransaction.bytes,
          manifestJson: activeInTransaction.manifestJson,
          errorMessage: activeInTransaction.errorMessage,
          attempt: activeInTransaction.attempt,
          createdAt: activeInTransaction.createdAt,
          updatedAt: activeInTransaction.updatedAt,
          completedAt: activeInTransaction.completedAt,
        } satisfies ExportPackageRecord;
      }
      const created = await tx.exportPackage.create({
        data: { projectId: project.id, clipCount: packagable.length },
      });
      const dedupeKey = `export.package.requested:${created.id}`;
      await tx.outboxEvent.create({
        data: {
          eventType: "export.package.requested",
          aggregateId: created.id,
          schemaVersion: 1,
          dedupeKey,
          payload: { exportId: created.id },
        },
      });
      return {
        id: created.id,
        projectId: created.projectId,
        status: created.status as ExportPackageRecord["status"],
        clipCount: created.clipCount,
        includedCount: created.includedCount,
        excludedCount: created.excludedCount,
        storageKey: created.storageKey,
        bytes: created.bytes,
        manifestJson: created.manifestJson,
        errorMessage: created.errorMessage,
        attempt: created.attempt,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
        completedAt: created.completedAt,
      } satisfies ExportPackageRecord;
    });
    const dedupeKey = `export.package.requested:${record.id}`;
    try {
      await this.queueService.addExportPackageJob({ exportId: record.id });
      await this.prisma.outboxEvent.updateMany({
        where: { dedupeKey, status: "pending" },
        data: {
          status: "delivered",
          deliveredAt: new Date(),
          leaseToken: null,
          leaseUntil: null,
          lastError: null,
        },
      });
    } catch (error) {
      // The durable intent remains pending; maintenance retries it after
      // Redis recovers. Never mark a valid export failed merely because the
      // dispatch layer is temporarily unavailable.
      this.logger.warn(
        `Export dispatch deferred to outbox exportId=${record.id}: ${error instanceof Error ? error.message.slice(0, 160) : "queue unavailable"}`,
      );
    }
    this.logger.log(
      `Queued export package ${record.id} for project ${project.id} (${packagable.length} validated clip(s))`,
    );
    return record;
  }

  async list(userId: string, projectId: string): Promise<ExportPackageRecord[]> {
    await this.ownProject(userId, projectId);
    return this.exportRepo.listByProject(projectId, 20);
  }

  async get(userId: string, exportId: string): Promise<ExportPackageRecord> {
    return this.ownedPackage(userId, exportId);
  }

  /**
   * Issue a short-lived signed URL for a finished package. The URL itself is
   * never logged or returned in list/detail responses.
   */
  async issueDownload(
    userId: string,
    exportId: string,
  ): Promise<{ readonly url: string; readonly expires: number; readonly filename: string }> {
    const record = await this.ownedPackage(userId, exportId);
    if (record.status !== "ready" || record.storageKey === null || record.bytes === null) {
      throw new BadRequestException("Export package is not ready for download yet.");
    }
    const filename = `spikeclip-export-${record.id.slice(0, 8)}.zip`;
    const signed: ExportSignedDownload = this.downloadSigner.issue(record.projectId, record.id, filename);
    this.logger.log(`Export package download issued exportId=${record.id} actor=${userId}`);
    await this.audit.record({
      actorUserId: userId,
      projectId: record.projectId,
      action: "export.download_issued",
      targetType: "export_package",
      targetId: record.id,
      metadata: { bytes: record.bytes, expires: signed.expires },
    });
    return { url: signed.url, expires: signed.expires, filename };
  }

  // ── authorization ─────────────────────────────────────────────────────────

  /**
   * Signature-gated file resolution for the public download route. Runs BEFORE
   * any storage lookup, and the project path must match the export's owning
   * project so a valid signature for one export can never be presented under
   * another project's URL.
   */
  async resolveFile(
    projectId: string,
    exportId: string,
    expiresRaw: string | undefined,
    sig: string | undefined,
  ): Promise<{ readonly storageKey: string; readonly filename: string }> {
    const verdict = this.downloadSigner.verify(exportId, expiresRaw, sig);
    if (!verdict.ok) {
      if (verdict.kind === "expired") {
        throw new BadRequestException("The signed download URL has expired. Request a new one.");
      }
      throw new ForbiddenException("Invalid download signature");
    }
    const record = await this.exportRepo.findById(exportId);
    if (record === null || record.projectId !== projectId) {
      throw new NotFoundException("Export package not found");
    }
    if (record.status !== "ready" || record.storageKey === null) {
      throw new NotFoundException("Export package not found");
    }
    return { storageKey: record.storageKey, filename: `spikeclip-export-${record.id.slice(0, 8)}.zip` };
  }

  /**
   * 404 for unknown projects and cross-tenant access alike (no probing).
   * Exporting is open to every organization role (SECURITY-AUTH.md §6), which
   * is why this asks for `exportClips` and not `editProjects`.
   */
  private async ownProject(userId: string, projectId: string) {
    const grant = await this.access.requireExport(projectId, userId);
    return grant.project;
  }

  private async ownedPackage(userId: string, exportId: string): Promise<ExportPackageRecord> {
    const record = await this.exportRepo.findById(exportId);
    if (record === null) throw new NotFoundException("Export package not found");
    await this.ownProject(userId, record.projectId);
    return record;
  }
}
