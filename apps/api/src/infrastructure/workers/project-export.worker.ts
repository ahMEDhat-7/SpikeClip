import { Logger } from "@nestjs/common";
import { Job as BullMQJob, Worker } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { StorageService } from "../storage/storage.interface";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { unlink, mkdir, stat, rename } from "fs/promises";
import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import { join } from "path";
import { ProjectExportJobData } from "../../domain/services/queue";
import {
  ClipStatus,
  FfmpegCodec,
  VERTICAL_CROP_FILTER,
  CLIPS_STORAGE_PREFIX,
  MimeTypes,
} from "@spikeclip/shared";

const execFileAsync = promisify(execFile);
const TMP_DIR = "/tmp/spikeclips-project-export";

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

export function createProjectExportWorker(
  prisma: PrismaService,
  storage: StorageService
): Worker {
  const logger = new Logger("ProjectExportWorker");

  const worker = new Worker(
    "project-export",
    async (bullJob: BullMQJob<ProjectExportJobData>) => {
      const { clipId, projectId, sourceId, videoUrl, startTime, endTime } = bullJob.data;
      logger.log(`Processing project export clip ${clipId}`);

      await mkdir(TMP_DIR, { recursive: true });

      try {
        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { status: ClipStatus.PROCESSING, startedAt: new Date(), progress: 10 },
        });

        const duration = endTime - startTime;
        const tmpInput = join(TMP_DIR, `${clipId}-source.mp4`);
        const tmpCropped = join(TMP_DIR, `${clipId}-cropped.mp4`);
        const tmpOutput = join(TMP_DIR, `${clipId}-output.mp4`);

        // Step 1: Read the user-authorized original from private object storage.
        // YouTube watch URLs are metadata identifiers, never media download sources.
        const source = await prisma.projectSource.findUnique({
          where: { id: sourceId },
          select: { projectId: true, mediaStatus: true, storageKey: true, rightsConfirmed: true },
        });
        if (!source || source.projectId !== projectId || !source.rightsConfirmed ||
            source.mediaStatus !== "available" || !source.storageKey) {
          throw new Error("Authorized source media is unavailable. Confirm rights and upload the original video before exporting.");
        }
        const mediaStream = await storage.createReadStream(source.storageKey);
        await pipeline(mediaStream, createWriteStream(tmpInput));
        const tmpSection = join(TMP_DIR, `${clipId}-section.mp4`);
        await execFileAsync("ffmpeg", [
          "-y", "-ss", String(startTime), "-i", tmpInput, "-t", String(duration),
          "-c:v", "libx264", "-c:a", "aac", tmpSection,
        ]);
        await unlink(tmpInput).catch(() => undefined);
        await rename(tmpSection, tmpInput);

        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { progress: 40 },
        });

        // Step 2: Vertical crop
        await execFileAsync("ffmpeg", [
          "-y", "-i", tmpInput,
          "-vf", VERTICAL_CROP_FILTER,
          "-c:v", FfmpegCodec.VIDEO, "-c:a", FfmpegCodec.AUDIO,
          tmpCropped,
        ]);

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
        ]);

        await prisma.generatedClip.update({
          where: { id: clipId },
          data: { progress: 85 },
        });

        // Step 4: Upload to storage
        const storageKey = `${CLIPS_STORAGE_PREFIX}${projectId}/${clipId}-${randomUUID().slice(0, 8)}.mp4`;
        await storage.uploadFromFile(tmpOutput, storageKey, MimeTypes.VIDEO_MP4);
        const fileSize = (await stat(tmpOutput)).size;

        // Step 5: Update DB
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

        // Step 6: Cleanup
        await unlink(tmpInput).catch(() => {});
        await unlink(tmpCropped).catch(() => {});
        await unlink(tmpOutput).catch(() => {});

        logger.log(`Completed project export clip ${clipId}: ${storageKey}`);
      } catch (error) {
        const raw = error instanceof Error ? error.message : "Unknown error";
        const message = raw
          .replace(/\/[^\s:]+/g, "[path]")
          .replace(/(?:password|secret|token|key)[=:]\S+/gi, "[redacted]")
          .slice(0, 200);
        logger.error(`Project export clip ${clipId} failed: ${message}`);

        const finalAttempt = bullJob.attemptsMade + 1 >= (bullJob.opts.attempts ?? 1);
        await prisma.generatedClip.update({
          where: { id: clipId },
          data: {
            status: finalAttempt ? ClipStatus.FAILED : ClipStatus.PROCESSING,
            errorMessage: finalAttempt ? message : "Temporary processing failure. Retrying automatically.",
            ...(finalAttempt ? { completedAt: new Date() } : {}),
          },
        }).catch(() => {});

        // The queue is configured for bounded retries. Propagate failures so
        // transient YouTube/FFmpeg/storage errors actually use that budget.
        throw error;
      }
    },
    {
      connection: connectionOptions,
      concurrency: parseInt(process.env.PROJECT_EXPORT_WORKER_CONCURRENCY || "3"),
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
