import { Logger } from "@nestjs/common";
import { Job as BullMQJob, UnrecoverableError, Worker } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { StorageService } from "../storage/storage.interface";
import { FfmpegService } from "../external/ffmpeg.service";
import { CaptionOverlay, MusicMixConfig } from "../../domain/services/video-processor";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { unlink, mkdir, mkdtemp, rm, stat, access, rename, writeFile } from "fs/promises";
import { join } from "path";
import type { StudioAction } from "@spikeclip/shared";
import {
  QueueName,
  ClipStatus,
  Platform,
  Quality,
  Format,
  type QualityValue,
  type FormatValue,
  FfmpegCodec,
  VERTICAL_CROP_FILTER,
  MUSIC_SIGNED_URL_TTL,
  CLIPS_STORAGE_PREFIX,
  MimeTypes,
  PLATFORM_CAST,
} from "@spikeclip/shared";
import { publishClipProgress } from "../redis/progress-publisher";
import { isClipExportJobContract } from "./queue-payload-contracts";
import { parseWorkerConcurrency } from "./worker-classes";

const execFileAsync = promisify(execFile);
const FFMPEG_TIMEOUT_MS = 10 * 60 * 1_000;
const FFMPEG_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const TMP_DIR = "/tmp/spikeclips-export";

async function runFfmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("ffmpeg", args, {
    timeout: FFMPEG_TIMEOUT_MS,
    killSignal: "SIGTERM",
    maxBuffer: FFMPEG_MAX_BUFFER_BYTES,
  });
}

interface ClipExportJobData {
  jobId: string;
  clipId: string;
  sceneIndex: number;
  startTime: number;
  endTime: number;
  vertical?: boolean;
  platform?: string;
  format?: string;
  quality?: string;
  captions?: CaptionOverlay[];
  music?: MusicMixConfig;
  templateId?: string;
  templateConfig?: Record<string, unknown>;
  actions?: StudioAction[];
}

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function createClipWorker(
  prisma: PrismaService,
  storage: StorageService,
  ffmpeg?: FfmpegService
): Worker {
  const logger = new Logger("ClipWorker");

  const worker = new Worker(
    QueueName.EXPORT,
    async (bullJob: BullMQJob<unknown>) => {
      if (!isClipExportJobContract(bullJob.data)) {
        throw new UnrecoverableError("Invalid clip-export queue payload.");
      }
      const data = bullJob.data as unknown as ClipExportJobData;
      const {
        jobId, clipId, sceneIndex, startTime, endTime,
        vertical, captions, music, templateConfig, actions,
      } = data;
      logger.log(`Processing clip ${clipId} (scene ${sceneIndex}) for job ${jobId}`);

      await mkdir(TMP_DIR, { recursive: true });
      // Each attempt gets isolated files so retries cannot collide.
      const workDir = await mkdtemp(join(TMP_DIR, `clip-${clipId}-`));
      let uploadedStorageKey: string | null = null;
      let completionCommitted = false;

      try {
        await prisma.clip.update({
          where: { id: clipId },
          data: { status: ClipStatus.PROCESSING, startedAt: new Date(), progress: 0 },
        });

        publishClipProgress(jobId, clipId, 5, "acquiring_source");

        const tmpInput = join(workDir, "source.mp4");
        const tmpCropped = join(workDir, "cropped.mp4");
        const tmpCaptions = join(workDir, "captions.mp4");
        const tmpEffects = join(workDir, "effects.mp4");
        const tmpOutput = join(workDir, "output.mp4");

        const duration = endTime - startTime;

        // Step 1: Reuse the pre-downloaded shared source when available,
        // otherwise fall back to downloading this section directly.
        const jobRecord = await prisma.job.findUnique({
          where: { id: jobId },
          select: { sourceKey: true, sourceStart: true },
        });
        const sourceKey = jobRecord?.sourceKey ?? null;
        const sourceStart = jobRecord?.sourceStart ?? 0;

        let usedSharedSource = false;
        if (sourceKey) {
          for (let attempt = 0; attempt < 5; attempt++) {
            if (await fileExists(sourceKey)) {
              usedSharedSource = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
        }

        if (usedSharedSource && sourceKey) {
          const offset = Math.max(0, startTime - sourceStart);
          await runFfmpeg([
            "-y",
            "-ss", String(offset),
            "-i", sourceKey,
            "-t", String(duration),
            "-c:v", FfmpegCodec.VIDEO, "-c:a", FfmpegCodec.AUDIO,
            tmpInput,
          ]);
          logger.log(`Reused shared source for clip ${clipId} (offset ${offset}s)`);
        } else {
          throw new Error(
            "Authorized shared source media is unavailable. Upload the original video through the project source flow before exporting clips.",
          );
        }

        publishClipProgress(jobId, clipId, 25, "cropping_vertical");

        // Step 2: Vertical crop or pass-through encode
        if (vertical) {
          await runFfmpeg([
            "-y", "-i", tmpInput,
            "-vf", VERTICAL_CROP_FILTER,
            "-c:v", FfmpegCodec.VIDEO, "-c:a", FfmpegCodec.AUDIO,
            tmpCropped,
          ]);
        } else {
          await runFfmpeg([
            "-y", "-i", tmpInput,
            "-t", String(duration),
            "-c:v", FfmpegCodec.VIDEO, "-c:a", FfmpegCodec.AUDIO,
            tmpCropped,
          ]);
        }

        let currentFile = tmpCropped;
        publishClipProgress(jobId, clipId, 40, "applying_captions");

        // Step 3: Caption overlay
        if (captions && captions.length > 0) {
          if (!ffmpeg) throw new Error("Caption rendering is unavailable on this worker.");
          await ffmpeg.overlayCaptions(currentFile, tmpCaptions, captions, duration);
          currentFile = tmpCaptions;
          logger.log(`Applied ${captions.length} caption(s) with timing to clip ${clipId}`);
        }

        publishClipProgress(jobId, clipId, 55, "applying_effects");

        // Step 4: Template effects
        if (templateConfig) {
          if (!ffmpeg) throw new Error("Template effects are unavailable on this worker.");
          await ffmpeg.applyTemplateEffects(currentFile, tmpEffects, templateConfig);
          currentFile = tmpEffects;
          logger.log(`Applied template effects to clip ${clipId}`);
        }

        // Step 4.5: Apply StudioActions
        if (actions && actions.length > 0) {
          if (!ffmpeg) throw new Error("Studio editing actions are unavailable on this worker.");
          const actionsOutput = join(workDir, "actions.mp4");
          await ffmpeg.applyStudioActions(
            currentFile,
            actionsOutput,
            actions,
            PLATFORM_CAST[data.platform || Platform.YOUTUBE_SHORTS] || "youtube-shorts",
            (data.quality as QualityValue) || Quality.P1080,
            (data.format as FormatValue) || Format.MP4,
            0,
            duration
          );
          currentFile = actionsOutput;
          logger.log(`Applied ${actions.length} studio action(s) to clip ${clipId}`);
        }

        publishClipProgress(jobId, clipId, 70, "mixing_music");

        // Step 5: Music mix
        if (music) {
          if (!ffmpeg) throw new Error("Audio mixing is unavailable on this worker.");
          const musicSignedUrl = await storage.getSignedUrl(music.fileKey, MUSIC_SIGNED_URL_TTL);
          const sanitizedKey = music.fileKey.replace(/[^a-zA-Z0-9._-]/g, "_");
          const musicPath = join(workDir, `music-${sanitizedKey}`);
          const response = await fetch(musicSignedUrl);
          if (!response.ok) throw new Error(`Failed to download music: ${response.status}`);
          const buffer = Buffer.from(await response.arrayBuffer());
          await writeFile(musicPath, buffer);
          if (!(await fileExists(musicPath))) throw new Error("Music asset could not be staged.");
          await ffmpeg.mixAudio(currentFile, musicPath, tmpOutput, music, duration);
          currentFile = tmpOutput;
          logger.log(`Mixed music into clip ${clipId}`);
        }

        publishClipProgress(jobId, clipId, 85, "uploading");

        // Step 6: If no music mix wrote to tmpOutput, copy current state there
        if (currentFile !== tmpOutput) {
          await rename(currentFile, tmpOutput);
        }

        // Step 7: Upload to storage
        const storageKey = `${CLIPS_STORAGE_PREFIX}${jobId}/${sceneIndex}-${randomUUID().slice(0, 8)}.mp4`;
        // Track before the call: object storage may commit even if its response is lost.
        uploadedStorageKey = storageKey;
        await storage.uploadFromFile(tmpOutput, storageKey, MimeTypes.VIDEO_MP4);
        const fileUrl = storageKey;
        const fileSize = (await stat(tmpOutput)).size;

        publishClipProgress(jobId, clipId, 95, "finalizing");

        // Step 8: Update DB
        await prisma.clip.update({
          where: { id: clipId },
          data: {
            status: ClipStatus.COMPLETED,
            progress: 100,
            fileUrl,
            fileSize,
            duration,
            completedAt: new Date(),
          },
        });
        completionCommitted = true;

        publishClipProgress(jobId, clipId, 100, "completed");

        // Temporary files are removed in finally, including retry failures.

        // Step 10: Cleanup shared source when all clips for this job are done
        try {
          const pendingClips = await prisma.clip.count({
            where: { jobId, status: { in: [ClipStatus.PENDING, ClipStatus.PROCESSING] } },
          });
          if (pendingClips === 0 && jobRecord?.sourceKey) {
            await unlink(jobRecord.sourceKey).catch(() => {});
            logger.log(`Cleaned up shared source for job ${jobId}`);
          }
        } catch {
          // Non-critical: source cleanup failure shouldn't fail the job
        }

        logger.log(`Completed clip ${clipId}: ${fileUrl}`);
      } catch (error) {
        if (uploadedStorageKey) {
          try {
            const persisted = await prisma.clip.findUnique({
              where: { id: clipId },
              select: { fileUrl: true, status: true },
            });
            if (persisted?.fileUrl === uploadedStorageKey && persisted.status === ClipStatus.COMPLETED) {
              completionCommitted = true;
              logger.warn(`Recovered ambiguous clip completion commit for ${clipId}`);
              return;
            }
          } catch {
            // Do not overwrite a possibly committed completion with FAILED.
            logger.error(`Could not verify clip completion for ${clipId}; leaving database state unchanged`);
            throw error;
          }
        }
        const raw = error instanceof Error ? error.message : "Unknown error";
        const message = raw
          .replace(/\/[^\s:]+/g, "[path]")
          .replace(/(?:password|secret|token|key)[=:]\S+/gi, "[redacted]")
          .slice(0, 200);
        logger.error(`Clip ${clipId} failed: ${message}`);
        const finalAttempt = bullJob.attemptsMade + 1 >= (bullJob.opts.attempts ?? 1);
        await prisma.clip.update({
          where: { id: clipId },
          data: {
            status: finalAttempt ? ClipStatus.FAILED : ClipStatus.PROCESSING,
            errorMessage: finalAttempt ? message : "Temporary rendering failure. Retrying automatically.",
            ...(finalAttempt ? { completedAt: new Date() } : {}),
          },
        });

        if (finalAttempt) publishClipProgress(jobId, clipId, 0, "failed");
        // Let BullMQ apply the configured retry/backoff instead of recording a
        // successful queue completion for a failed render.
        throw error;
      } finally {
        await rm(workDir, { recursive: true, force: true }).catch((cleanupError: unknown) => {
          logger.warn(`Temporary clip workspace cleanup failed for ${clipId}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`);
        });
        if (uploadedStorageKey && !completionCommitted) {
          try {
            const persisted = await prisma.clip.findUnique({
              where: { id: clipId },
              select: { fileUrl: true },
            });
            if (persisted?.fileUrl !== uploadedStorageKey) {
              await storage.delete(uploadedStorageKey).catch((cleanupError: unknown) => {
                logger.warn(`Unreferenced clip output cleanup failed for ${clipId}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`);
              });
            }
          } catch {
            // An unavailable DB read is not proof that the object is unused.
            logger.error(`Could not verify clip output reference for ${clipId}; preserving ${uploadedStorageKey}`);
          }
        }
      }
    },
    {
      connection: connectionOptions,
      concurrency: parseWorkerConcurrency(process.env.CLIP_WORKER_CONCURRENCY, 3),
    }
  );

  worker.on("failed", (job, err) => {
    logger.error(`Clip job ${job?.id} failed: ${err.message}`);
  });

  worker.on("ready", () => {
    logger.log("Clip worker ready");
  });

  return worker;
}
