import { Inject, Injectable } from "@nestjs/common";
import {
  estimateCost,
  parseStoredTranscript,
  type CostEstimate,
  type TranscriptionUsageInput,
  type RenderUsageInput,
} from "@spikeclip/shared";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { ProjectAccessService } from "./project-access.service";

/**
 * FR-019 per-project usage and cost visibility.
 *
 * Computed at read time from the rows the pipeline already persists —
 * ContentMap (ASR provider/model + transcript), RenderJob/GeneratedClip
 * (render time and output minutes), MediaAsset (storage bytes) and
 * ExportPackage (archives). No duplicate write path, so usage can never
 * drift from what actually happened; nothing here enforces a quota (PRD
 * §19: quotas only when a billing policy exists — plans/limits stay where
 * they are, on User.analysesLimit).
 *
 * Every number is either a count, a duration derived from persisted
 * timestamps, or a BigInt-safe byte string — never a float money value.
 * Cost is an *estimate* from the shared versioned table (see
 * `packages/shared/src/usage/cost-estimate.ts`).
 */

export interface ProviderUsageRow {
  provider: string;
  model: string;
  count: number;
  minutes: number;
  lastAt: Date;
}

export interface RendererUsageRow {
  rendererVersion: string;
  count: number;
  durationMs: number;
  outputMinutes: number;
}

export interface StorageUsageRow {
  kind: string;
  bytes: string;
  count: number;
}

export interface ProjectUsageReport {
  projectId: string;
  transcription: {
    count: number;
    minutes: number;
    byProvider: ProviderUsageRow[];
  };
  renders: {
    count: number;
    succeeded: number;
    failed: number;
    processingMs: number;
    outputMinutes: number;
    byRenderer: RendererUsageRow[];
  };
  storage: {
    totalBytes: string;
    byKind: StorageUsageRow[];
  };
  exports: {
    count: number;
    completed: number;
    bytes: number;
  };
  estimatedCost: CostEstimate;
}

@Injectable()
export class UsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
  ) {}

  /** Read access is enough: usage is project data like any other read. */
  async getProjectUsage(userId: string, projectId: string): Promise<ProjectUsageReport> {
    await this.access.requireView(projectId, userId);

    const [contentMaps, renderJobs, mediaAssets, exportPackages] = await Promise.all([
      this.prisma.contentMap.findMany({
        where: { projectId },
        select: { provider: true, model: true, segments: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.renderJob.findMany({
        where: { clip: { projectId } },
        select: {
          status: true,
          rendererVersion: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
          clip: { select: { duration: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.mediaAsset.groupBy({
        by: ["kind"],
        where: { projectId },
        _sum: { bytes: true },
        _count: { _all: true },
      }),
      this.prisma.exportPackage.findMany({
        where: { projectId },
        select: { status: true, bytes: true },
      }),
    ]);

    // --- transcription (FR-007/FR-019) ---------------------------------
    const byProviderMap = new Map<string, ProviderUsageRow>();
    let transcriptionMinutes = 0;
    for (const cm of contentMaps) {
      const key = `${cm.provider}\u0000${cm.model}`;
      const parsed = parseStoredTranscript(cm.segments);
      // Never under-report usage when persisted accounting input is corrupt.
      // The budget gate already fails closed on this condition; the report must
      // not contradict it by presenting malformed rows as zero-cost work.
      if (!parsed.ok) {
        throw new Error("Stored transcript is invalid; project usage cannot be accounted safely.");
      }
      const minutes =
        parsed.segments.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0) / 60;
      transcriptionMinutes += minutes;
      const row = byProviderMap.get(key) ?? {
        provider: cm.provider,
        model: cm.model,
        count: 0,
        minutes: 0,
        lastAt: cm.createdAt,
      };
      row.count += 1;
      row.minutes += minutes;
      if (cm.createdAt > row.lastAt) row.lastAt = cm.createdAt;
      byProviderMap.set(key, row);
    }

    // --- rendering ------------------------------------------------------
    const byRendererMap = new Map<string, RendererUsageRow>();
    let succeeded = 0;
    let failed = 0;
    let processingMs = 0;
    let outputMinutes = 0;
    for (const job of renderJobs) {
      const row = byRendererMap.get(job.rendererVersion) ?? {
        rendererVersion: job.rendererVersion,
        count: 0,
        durationMs: 0,
        outputMinutes: 0,
      };
      row.count += 1;
      if (job.status === "succeeded" || job.status === "ready") succeeded += 1;
      if (job.status === "failed") failed += 1;
      if (job.startedAt !== null && job.completedAt !== null) {
        const ms = job.completedAt.getTime() - job.startedAt.getTime();
        if (ms > 0) {
          processingMs += ms;
          row.durationMs += ms;
        }
      }
      if (job.clip.duration !== null && job.clip.duration > 0) {
        const minutes = job.clip.duration / 60;
        outputMinutes += minutes;
        row.outputMinutes += minutes;
      }
      byRendererMap.set(job.rendererVersion, row);
    }

    // --- storage --------------------------------------------------------
    let totalBytes = 0n;
    const byKind: StorageUsageRow[] = mediaAssets
      .map((m) => {
        const bytes = m._sum.bytes ?? 0n;
        totalBytes += bytes;
        return { kind: m.kind, bytes: bytes.toString(), count: m._count._all };
      })
      .sort((a, b) => (BigInt(a.bytes) > BigInt(b.bytes) ? -1 : 1));

    // --- exports --------------------------------------------------------
    const completedExports = exportPackages.filter((e) => e.status === "ready");
    const exportBytes = exportPackages.reduce((sum, e) => sum + (e.bytes ?? 0), 0);

    const transcriptions: TranscriptionUsageInput[] = [...byProviderMap.values()].map((r) => ({
      provider: r.provider,
      model: r.model,
      count: r.count,
      minutes: r.minutes,
    }));
    const renders: RenderUsageInput[] = [...byRendererMap.values()].map((r) => ({
      rendererVersion: r.rendererVersion,
      count: r.count,
      minutes: r.outputMinutes,
    }));

    return {
      projectId,
      transcription: {
        count: contentMaps.length,
        minutes: round2(transcriptionMinutes),
        byProvider: [...byProviderMap.values()].map((r) => ({ ...r, minutes: round2(r.minutes) })),
      },
      renders: {
        count: renderJobs.length,
        succeeded,
        failed,
        processingMs,
        outputMinutes: round2(outputMinutes),
        byRenderer: [...byRendererMap.values()].map((r) => ({
          ...r,
          outputMinutes: round2(r.outputMinutes),
        })),
      },
      storage: {
        totalBytes: totalBytes.toString(),
        byKind,
      },
      exports: {
        count: exportPackages.length,
        completed: completedExports.length,
        bytes: exportBytes,
      },
      estimatedCost: estimateCost({ transcriptions, renders }),
    };
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
