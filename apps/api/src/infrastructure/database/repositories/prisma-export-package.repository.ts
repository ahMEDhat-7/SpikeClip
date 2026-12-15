import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { RenderCandidate } from "@spikeclip/shared";
import { PrismaService } from "../prisma.service";
import type {
  ExportPackageRecord,
  ExportPackageRepository,
  ExportPackageStatus,
} from "../../../domain/repositories/export-package.repository";

interface StoredQaReport {
  readonly checks?: unknown;
}

function countPassedChecks(report: unknown): number | null {
  if (typeof report !== "object" || report === null) return null;
  const checks = (report as StoredQaReport).checks;
  if (!Array.isArray(checks)) return null;
  let passed = 0;
  for (const check of checks) {
    if (typeof check === "object" && check !== null && (check as { status?: unknown }).status === "pass") {
      passed++;
    }
  }
  return passed;
}

function toRecord(row: {
  id: string;
  projectId: string;
  status: string;
  clipCount: number;
  includedCount: number;
  excludedCount: number;
  storageKey: string | null;
  bytes: number | null;
  manifestJson: unknown;
  errorMessage: string | null;
  attempt: number;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}): ExportPackageRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    status: row.status as ExportPackageStatus,
    clipCount: row.clipCount,
    includedCount: row.includedCount,
    excludedCount: row.excludedCount,
    storageKey: row.storageKey,
    bytes: row.bytes,
    manifestJson: row.manifestJson,
    errorMessage: row.errorMessage,
    attempt: row.attempt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  };
}

@Injectable()
export class PrismaExportPackageRepository implements ExportPackageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: { projectId: string; clipCount: number }): Promise<ExportPackageRecord> {
    const row = await this.prisma.exportPackage.create({
      data: { projectId: data.projectId, clipCount: data.clipCount },
    });
    return toRecord(row);
  }

  async findById(id: string): Promise<ExportPackageRecord | null> {
    const row = await this.prisma.exportPackage.findUnique({ where: { id } });
    return row === null ? null : toRecord(row);
  }

  async listByProject(projectId: string, limit: number): Promise<ExportPackageRecord[]> {
    const rows = await this.prisma.exportPackage.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: Math.max(1, Math.min(limit, 100)),
    });
    return rows.map(toRecord);
  }

  async findActiveByProject(projectId: string): Promise<ExportPackageRecord | null> {
    const row = await this.prisma.exportPackage.findFirst({
      where: { projectId, status: { in: ["queued", "running"] } },
      orderBy: { createdAt: "desc" },
    });
    return row === null ? null : toRecord(row);
  }

  async update(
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
  ): Promise<ExportPackageRecord> {
    // Field-by-field: Prisma's JSON input type is narrower than `unknown`, and
    // an explicit payload keeps an omitted key from being sent as `undefined`.
    const payload: Prisma.ExportPackageUpdateInput = {};
    if (data.status !== undefined) payload.status = data.status;
    if (data.includedCount !== undefined) payload.includedCount = data.includedCount;
    if (data.excludedCount !== undefined) payload.excludedCount = data.excludedCount;
    if (data.storageKey !== undefined) payload.storageKey = data.storageKey;
    if (data.bytes !== undefined) payload.bytes = data.bytes;
    if (data.manifestJson !== undefined) payload.manifestJson = data.manifestJson as Prisma.InputJsonValue;
    if (data.errorMessage !== undefined) payload.errorMessage = data.errorMessage;
    if (data.attempt !== undefined) payload.attempt = data.attempt;
    if (data.completedAt !== undefined) payload.completedAt = data.completedAt;

    const row = await this.prisma.exportPackage.update({ where: { id }, data: payload });
    return toRecord(row);
  }

  async findRenderCandidates(projectId: string): Promise<RenderCandidate[]> {
    const rows = await this.prisma.renderJob.findMany({
      where: { clip: { projectId } },
      // Deterministic order → deterministic archive contents.
      orderBy: [{ completedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        status: true,
        qaOutcome: true,
        qaReport: true,
        clip: { select: { id: true, duration: true } },
        artifact: { select: { mediaAsset: { select: { storageKey: true } } } },
      },
    });

    return rows.map((row) => {
      const mediaAsset = row.artifact?.mediaAsset ?? null;
      const durationSec = row.clip.duration;
      return {
        renderId: row.id,
        clipId: row.clip.id ?? "",
        status: row.status,
        qaOutcome: row.qaOutcome,
        qaChecksPassed: countPassedChecks(row.qaReport),
        hasArtifact: row.artifact !== null && mediaAsset !== null,
        storageKey: mediaAsset?.storageKey ?? null,
        durationMs:
          typeof durationSec === "number" && Number.isFinite(durationSec)
            ? Math.round(durationSec * 1000)
            : null,
      };
    });
  }
}
