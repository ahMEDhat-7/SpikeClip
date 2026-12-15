/**
 * B4 — export package worker (FR-017).
 *
 * One job = one `ExportPackage` id. Packaging is long, disk- and storage-bound
 * work, so it never runs in an HTTP request (AGENTS.md).
 *
 * Contract:
 *  - Idempotent: a package already `ready` is skipped; a claim is a single
 *    conditional `updateMany` so duplicate queue delivery cannot build twice.
 *  - Only QA-validated renders enter the archive (`partitionRenderCandidates`,
 *    shared with the API so the reported and packaged sets cannot diverge).
 *  - Everything else is recorded in `metadata.json` as an exclusion with a
 *    human-readable reason — nothing is silently dropped.
 *  - Failures are sanitized: the stored message is ours, never a storage key,
 *    stack trace or provider payload.
 */
import { Logger } from "@nestjs/common";
import { Job as BullMQJob, UnrecoverableError, Worker } from "bullmq";
import {
  QueueName,
  createZip,
  partitionRenderCandidates,
  exportClipFilename,
  serializeExportManifest,
  zipSizeUpperBound,
  ExportManifestSchema,
  type ExportManifest,
  type ExportClipEntry,
  type ExcludedRender,
} from "@spikeclip/shared";
import { PrismaService } from "../database/prisma.service";
import type { StorageService } from "../storage/storage.interface";

export interface ExportPackageJobData {
  exportId: string;
}

export interface ExportPackageDeps {
  prisma: PrismaService;
  storage: StorageService;
}

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

/**
 * Hard ceiling on the in-memory archive. The writer is deliberately not
 * ZIP64-capable, and a worker must not be able to exhaust its own heap, so a
 * package larger than this fails with an actionable message instead of an OOM.
 */
const MAX_PACKAGE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
/** A `running` claim older than this is considered abandoned and reclaimable. */
const STALE_CLAIM_MS = 15 * 60 * 1000;

/** Failure whose message is safe to persist (never a key, path or payload). */
class PackagingError extends Error {}

function assertPayload(raw: unknown): asserts raw is ExportPackageJobData {
  if (typeof raw !== "object" || raw === null) {
    throw new UnrecoverableError("Export package job payload must be an object");
  }
  const { exportId } = raw as Record<string, unknown>;
  if (typeof exportId !== "string" || exportId.length === 0) {
    throw new UnrecoverableError("Export package job payload requires an exportId string");
  }
}

function sanitize(error: unknown): string {
  if (error instanceof PackagingError) return error.message.slice(0, 300);
  return "Packaging failed unexpectedly; see server logs for details.";
}

/** Number of `pass` checks in a stored `QaReport`; `null` when unavailable. */
function countPassedChecks(report: unknown): number | null {
  if (typeof report !== "object" || report === null) return null;
  const checks = (report as { readonly checks?: unknown }).checks;
  if (!Array.isArray(checks)) return null;
  let passed = 0;
  for (const check of checks) {
    if (
      typeof check === "object" &&
      check !== null &&
      (check as { readonly status?: unknown }).status === "pass"
    ) {
      passed++;
    }
  }
  return passed;
}

async function readAll(storage: StorageService, key: string): Promise<Buffer> {
  const stream = await storage.createReadStream(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

async function markFailed(
  prisma: PrismaService,
  exportId: string,
  message: string,
): Promise<void> {
  await prisma.exportPackage.updateMany({
    where: { id: exportId, status: { in: ["queued", "running"] } },
    data: { status: "failed", errorMessage: message, completedAt: new Date() },
  });
}

async function claim(prisma: PrismaService, exportId: string): Promise<boolean> {
  const staleBefore = new Date(Date.now() - STALE_CLAIM_MS);
  const result = await prisma.exportPackage.updateMany({
    where: {
      id: exportId,
      OR: [
        { status: { in: ["queued", "failed"] } },
        { status: "running", updatedAt: { lt: staleBefore } },
      ],
    },
    data: { status: "running", attempt: { increment: 1 }, errorMessage: null },
  });
  return result.count === 1;
}

export async function buildExportPackage(
  deps: ExportPackageDeps,
  exportId: string,
  options: { readonly isFinalAttempt?: boolean } = {},
): Promise<void> {
  const { prisma, storage } = deps;

  const record = await prisma.exportPackage.findUnique({ where: { id: exportId } });
  if (record === null) {
    throw new UnrecoverableError(`Export package ${exportId} no longer exists`);
  }
  if (record.status === "ready") return; // idempotent re-delivery
  if (!(await claim(prisma, exportId))) return; // another delivery owns it

  try {
    const project = await prisma.project.findUnique({ where: { id: record.projectId } });
    if (project === null) throw new PackagingError("Owning project no longer exists.");

    const rows = await prisma.renderJob.findMany({
      where: { clip: { projectId: record.projectId } },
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

    const candidates = rows.map((row) => {
      const durationSec = row.clip.duration;
      return {
        renderId: row.id,
        clipId: row.clip.id,
        status: row.status,
        qaOutcome: row.qaOutcome,
        qaChecksPassed: countPassedChecks(row.qaReport),
        hasArtifact: row.artifact !== null && row.artifact.mediaAsset !== null,
        storageKey: row.artifact?.mediaAsset?.storageKey ?? null,
        durationMs:
          typeof durationSec === "number" && Number.isFinite(durationSec)
            ? Math.round(durationSec * 1000)
            : null,
      };
    });

    const { packagable, excluded } = partitionRenderCandidates(candidates);
    if (packagable.length === 0) {
      throw new PackagingError("No validated renders are available to package.");
    }

    const clips: ExportClipEntry[] = [];
    const drops: ExcludedRender[] = [...excluded];
    const fileEntries: Array<{ name: string; data: Uint8Array }> = [];
    let totalClipBytes = 0;

    for (const render of packagable) {
      let bytes: Buffer;
      try {
        bytes = await readAll(storage, render.storageKey);
      } catch {
        // Unreadable artifact: exclude with a reason, keep packaging the rest.
        drops.push({ renderId: render.renderId, reason: "stored artifact could not be read" });
        continue;
      }
      if (bytes.length === 0) {
        drops.push({ renderId: render.renderId, reason: "stored artifact is empty" });
        continue;
      }

      const path = `clips/${exportClipFilename(clips.length)}`;
      fileEntries.push({ name: path, data: bytes });
      totalClipBytes += bytes.length;
      clips.push({
        renderId: render.renderId,
        clipId: render.clipId,
        path,
        bytes: bytes.length,
        durationMs: render.durationMs,
        qaOutcome: render.qaOutcome,
        qaChecksPassed: render.qaChecksPassed,
      });
    }

    if (clips.length === 0) {
      throw new PackagingError("No render artifact could be read for packaging.");
    }

    const source = await prisma.projectSource.findFirst({
      where: { projectId: record.projectId },
      orderBy: { createdAt: "asc" },
      select: { id: true, youtubeVideoId: true, youtubeUrl: true, title: true },
    });

    const manifest: ExportManifest = {
      formatVersion: 1,
      generatedAt: new Date().toISOString(),
      generator: "spikeclip",
      project: { id: project.id, name: project.name },
      source:
        source === null
          ? null
          : {
              id: source.id,
              youtubeVideoId: source.youtubeVideoId,
              youtubeUrl: source.youtubeUrl,
              title: source.title,
            },
      clips,
      excluded: drops,
      totalClipBytes,
    };

    // Validate on write — a package can never ship a manifest consumers would
    // reject (the same schema the API and tests use).
    const parsed = ExportManifestSchema.safeParse(manifest);
    if (!parsed.success) {
      throw new PackagingError("Generated export manifest failed validation.");
    }

    fileEntries.push({ name: "metadata.json", data: serializeExportManifest(parsed.data) });
    fileEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const bound = zipSizeUpperBound(fileEntries);
    if (bound > MAX_PACKAGE_BYTES) {
      throw new PackagingError(
        `Package would exceed the ${Math.round(MAX_PACKAGE_BYTES / (1024 * 1024))} MiB limit; download clips individually instead.`,
      );
    }

    const archive = createZip(fileEntries);
    const storageKey = `exports/${record.projectId}/${record.id}.zip`;
    await storage.upload(Buffer.from(archive), storageKey, "application/zip");

    await prisma.exportPackage.update({
      where: { id: exportId },
      data: {
        status: "ready",
        storageKey,
        bytes: archive.length,
        clipCount: packagable.length,
        includedCount: clips.length,
        excludedCount: drops.length,
        manifestJson: parsed.data,
        errorMessage: null,
        completedAt: new Date(),
      },
    });
  } catch (error) {
    const message = sanitize(error);
    if (error instanceof PackagingError || error instanceof UnrecoverableError) {
      // Permanent: record it and do not ask BullMQ to retry the same outcome.
      await markFailed(prisma, exportId, message);
      return;
    }
    if (options.isFinalAttempt === true) {
      // Transient (storage/network) and out of attempts: record a sanitized
      // failure instead of leaving the row stuck in `running`.
      await markFailed(prisma, exportId, message);
      return;
    }
    // Transient: let BullMQ retry with backoff. The row stays `running` until
    // the next delivery's conditional claim (or its staleness window) re-takes it.
    throw error;
  }
}

export function createExportPackageWorker(deps: ExportPackageDeps): Worker {
  const logger = new Logger("ExportPackageWorker");
  return new Worker(
    QueueName.EXPORT_PACKAGE,
    async (job: BullMQJob) => {
      assertPayload(job.data);
      const attempts = job.opts.attempts ?? 1;
      logger.log(`Building export package ${job.data.exportId} (job ${job.id})`);
      await buildExportPackage(deps, job.data.exportId, {
        isFinalAttempt: job.attemptsMade + 1 >= attempts,
      });
      logger.log(`Export package ${job.data.exportId} processed`);
    },
    {
      connection: connectionOptions,
      concurrency: 1,
    },
  );
}
