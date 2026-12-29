import { Logger } from "@nestjs/common";
import { Job as BullMQJob, Worker, UnrecoverableError } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { StorageService } from "../storage/storage.interface";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdir, mkdtemp, rm, stat } from "fs/promises";
import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import { join } from "path";
import { ProjectExportJobData } from "../../domain/services/queue";
import { parseWorkerConcurrency } from "./worker-classes";
import {
  ClipStatus,
  FfmpegCodec,
  VERTICAL_CROP_FILTER,
  CLIPS_STORAGE_PREFIX,
  MimeTypes,
} from "@spikeclip/shared";

const execFileAsync = promisify(execFile);
const TMP_DIR = "/tmp/spikeclip-project-export";

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

export function isValidProjectExportJobData(value: unknown): value is ProjectExportJobData {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  const allowed = new Set(["clipId", "projectId", "sourceId", "sceneId", "videoUrl", "startTime", "endTime", "platform", "quality", "format"]);
  if (Object.keys(data).some((key) => !allowed.has(key))) return false;
  for (const key of ["clipId", "projectId", "sourceId", "sceneId", "videoUrl"]) {
    if (typeof data[key] !== "string" || !(data[key] as string).trim() || (data[key] as string).length > 2048) return false;
  }
  for (const key of ["platform", "quality", "format"]) {
    if (data[key] !== undefined && (typeof data[key] !== "string" || (data[key] as string).length > 64)) return false;
  }
  return typeof data.startTime === "number" && Number.isFinite(data.startTime) && data.startTime >= 0 &&
    typeof data.endTime === "number" && Number.isFinite(data.endTime) && data.endTime > data.startTime && data.endTime <= 10_800;
}
export function createProjectExportWorker(
  prisma: PrismaService,
  storage: StorageService
): Worker {
  const logger = new Logger("ProjectExportWorker");

  const worker = new Worker(
    "project-export",
    async (bullJob: BullMQJob<ProjectExportJobData>) => {
      const data: unknown = bullJob.data;
      if (!isValidProjectExportJobData(data)) {
        throw new UnrecoverableError("Invalid project-export queue payload.");
      }
      const { clipId, projectId, sourceId, sceneId, startTime, endTime } = data;
      logger.log(`Processing project export clip ${clipId}`);

      // Redis payloads are not authorization proofs. Re-check the full
      // clip → scene/source → project relationship before any state mutation.
      const clip = await prisma.generatedClip.findUnique({
        where: { id: clipId },
        select: { projectId: true, sourceId: true, sceneId: true },
      });
      if (!clip || clip.projectId !== projectId || clip.sourceId !== sourceId || clip.sceneId !== sceneId) {
        throw new UnrecoverableError("Project-export resource scope mismatch.");
      }
      const scene = await prisma.projectScene.findUnique({
        where: { id: sceneId },
        select: { projectId: true, sourceId: true, startTime: true, endTime: true },
      });
      if (!scene || scene.projectId !== projectId || scene.sourceId !== sourceId ||
          Math.abs(scene.startTime - startTime) > 0.001 || Math.abs(scene.endTime - endTime) > 0.001) {
        throw new UnrecoverableError("Project-export scene scope or time range mismatch.");
      }

      // Every attempt gets a private directory; retries cannot overwrite one another.
      await mkdir(TMP_DIR, { recursive: true });
      const workDir = await mkdtemp(join(TMP_DIR, "attempt-"));
      const tmpInput = join(workDir, "source.mp4");
      const tmpSection = join(workDir, "section.mp4");
      const tmpCropped = join(workDir, "cropped.mp4");
      const tmpOutput = join(workDir, "output.mp4");
      let uploadedStorageKey: string | undefined;
      let completionCommitted = false;

      try {
        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { status: ClipStatus.PROCESSING, startedAt: new Date(), progress: 10 },
        });

        const duration = endTime - startTime;
        if (!Number.isFinite(startTime) || !Number.isFinite(endTime) ||
            startTime < 0 || duration <= 0) {
          throw new Error("Invalid clip time range.");
        }

        // Step 1: Read the user-authorized original from private object storage.
        // YouTube watch URLs are metadata identifiers, never media download sources.
        const source = await prisma.projectSource.findUnique({
          where: { id: sourceId },
          select: { projectId: true, mediaStatus: true, storageKey: true, rightsConfirmed: true },
        });
        if (!source || source.projectId !== projectId || !source.rightsConfirmed ||
            source.mediaStatus !== "available" || !source.storageKey ||
            source.storageKey.startsWith("sources/scoped/")) {
          throw new Error("Authorized source media is unavailable. Confirm rights and upload the original video before exporting.");
        }
        const mediaStream = await storage.createReadStream(source.storageKey);
        await pipeline(mediaStream, createWriteStream(tmpInput));
        await execFileAsync("ffmpeg", [
          "-y", "-ss", String(startTime), "-i", tmpInput, "-t", String(duration),
          "-c:v", "libx264", "-c:a", "aac", tmpSection,
        ], { timeout: 300_000, killSignal: "SIGTERM", maxBuffer: 8 * 1024 * 1024 });

        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { progress: 40 },
        });

        // Step 2: Vertical crop
        await execFileAsync("ffmpeg", [
          "-y", "-i", tmpSection,
          "-vf", VERTICAL_CROP_FILTER,
          "-c:v", FfmpegCodec.VIDEO, "-c:a", FfmpegCodec.AUDIO,
          tmpCropped,
        ], { timeout: 300_000, killSignal: "SIGTERM", maxBuffer: 8 * 1024 * 1024 });

        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { progress: 70 },
        });

        // Step 3: Final encode
        await execFileAsync("ffmpeg", [
          "-y", "-i", tmpCropped,
          "-t", String(duration),
          "-c:v", FfmpegCodec.VIDEO, "-c:a", FfmpegCodec.AUDIO,
          tmpOutput,
        ], { timeout: 300_000, killSignal: "SIGTERM", maxBuffer: 8 * 1024 * 1024 });

        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { progress: 85 },
        });

        // Step 4: Upload to storage
        const storageKey = `${CLIPS_STORAGE_PREFIX}${projectId}/${clipId}-${randomUUID()}.mp4`;
        // Set before the request: object storage may commit even if its
        // acknowledgement is lost or the client connection fails.
        uploadedStorageKey = storageKey;
        await storage.uploadFromFile(tmpOutput, storageKey, MimeTypes.VIDEO_MP4);
        const fileSize = (await stat(tmpOutput)).size;

        // Step 5: Persist the object reference. If this rejects, the finally
        // block performs a read-after-write check before considering deletion.
        await prisma.generatedClip.update({
          where: { id: clipId },
          data: {
            status: ClipStatus.COMPLETED,
            progress: 100,
            outputStorageKey: storageKey,
            fileUrl: storageKey,
            size: fileSize,
            duration,
            completedAt: new Date(),
          },
        });
        completionCommitted = true;
        logger.log(`Completed project export clip ${clipId}: ${storageKey}`);
      } catch (error) {
        if (uploadedStorageKey) {
          try {
            const persisted = await prisma.generatedClip.findUnique({
              where: { id: clipId },
              select: { outputStorageKey: true, fileUrl: true, status: true },
            });
            if (
              persisted?.status === ClipStatus.COMPLETED &&
              (persisted.outputStorageKey === uploadedStorageKey || persisted.fileUrl === uploadedStorageKey)
            ) {
              // The completion transaction committed but its acknowledgement
              // was lost. Preserve the completed state and report queue success.
              completionCommitted = true;
              logger.warn("Recovered ambiguous project-export completion for clip " + clipId);
              return;
            }
          } catch (verificationError) {
            // A failed read cannot prove the output is unreferenced. Do not
            // overwrite a possibly committed completion with FAILED.
            logger.error(
              "Could not verify project-export completion for clip " + clipId + "; preserving state: " +
              (verificationError instanceof Error ? verificationError.message : "unknown error"),
            );
            throw error;
          }
        }

        const raw = error instanceof Error ? error.message : "Unknown error";
        const message = raw
          .replace(/\/[^\s:]+/g, "[path]")
          .replace(/(?:password|secret|token|key)[=:]\S+/gi, "[redacted]")
          .slice(0, 200);
        logger.error("Project export clip " + clipId + " failed: " + message);

        const finalAttempt = bullJob.attemptsMade + 1 >= (bullJob.opts.attempts ?? 1);
        await prisma.generatedClip.update({
          where: { id: clipId },
          data: {
            status: finalAttempt ? ClipStatus.FAILED : ClipStatus.PROCESSING,
            errorMessage: finalAttempt ? message : "Temporary processing failure. Retrying automatically.",
            ...(finalAttempt ? { completedAt: new Date() } : {}),
          },
        }).catch(() => {});

        // Propagate failures so transient errors use BullMQ's bounded retry budget.
        throw error;
      } finally {
        // Never let cleanup failures mask the processing result or retry signal.
        await rm(workDir, { recursive: true, force: true }).catch((cleanupError) => {
          logger.warn(`Could not remove temporary export directory for clip ${clipId}: ${cleanupError instanceof Error ? cleanupError.message : "unknown error"}`);
        });

        if (uploadedStorageKey && !completionCommitted) {
          // A rejected DB request can have an ambiguous commit outcome. Delete
          // only after a successful read proves the object is not referenced.
          try {
            const persisted = await prisma.generatedClip.findUnique({
              where: { id: clipId },
              select: { outputStorageKey: true, fileUrl: true },
            });
            if (
              persisted === null ||
              (persisted.outputStorageKey !== uploadedStorageKey && persisted.fileUrl !== uploadedStorageKey)
            ) {
              await storage.delete(uploadedStorageKey);
            }
          } catch (cleanupError) {
            logger.warn(`Could not safely verify or remove orphan export object for clip ${clipId}; preserving it: ${cleanupError instanceof Error ? cleanupError.message : "unknown error"}`);
          }
        }
      }
    },
    {
      connection: connectionOptions,
      concurrency: parseWorkerConcurrency(process.env.PROJECT_EXPORT_WORKER_CONCURRENCY, 3),
    }
  );

  worker.on("failed", (job, err) => {
    logger.error(`Project export job ${job?.id} failed: ${err.message}`);
  });

  worker.on("ready", () => {
    logger.log("Project export worker ready");
  });

  return worker;
}
