import { Logger } from "@nestjs/common";
import { Job as BullMQJob, UnrecoverableError, Worker } from "bullmq";
import { QueueName } from "@spikeclip/shared";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { PrismaService } from "../database/prisma.service";
import { FfmpegService } from "../external/ffmpeg.service";
import { YtdlpService } from "../external/ytdlp.service";
import type { StorageService } from "../storage/storage.interface";
import {
  TranscriptionError,
  type TranscriptionProvider,
} from "../external/transcription/transcription-provider.interface";

export interface TranscriptionJobData {
  projectId: string;
  sourceId: string;
}

export interface TranscriptionDeps {
  prisma: PrismaService;
  provider: TranscriptionProvider;
  ffmpeg: FfmpegService;
  ytdlp?: YtdlpService;
  storage?: StorageService;
}

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

const TMP_DIR = "/tmp/spikeclips-transcription";
/** ProjectSource.mediaStatus "available" marker for scoped (not yet fetched) media. */
const SCOPED_KEY_PREFIX = "sources/scoped/";
/** Fallback section end when the source duration is unknown (24 h ceiling). */
const MAX_SECTION_SECONDS = 86_400;

function assertPayload(raw: unknown): asserts raw is TranscriptionJobData {
  if (typeof raw !== "object" || raw === null) {
    throw new UnrecoverableError("Transcription job payload must be an object");
  }
  const { projectId, sourceId } = raw as Record<string, unknown>;
  if (typeof projectId !== "string" || projectId.length === 0 || typeof sourceId !== "string" || sourceId.length === 0) {
    throw new UnrecoverableError("Transcription job payload requires projectId and sourceId strings");
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

/**
 * Put the source media on local disk: prefer the already-acquired full object
 * in private storage (no re-download), fall back to a scoped yt-dlp download.
 */
async function acquireMedia(
  deps: TranscriptionDeps,
  source: { youtubeUrl: string; duration: number | null; mediaStatus: string; storageKey: string | null },
  mediaPath: string,
): Promise<void> {
  const { storageKey } = source;
  const storage = deps.storage;
  if (
    storage !== undefined &&
    source.mediaStatus === "available" &&
    storageKey !== null &&
    storageKey.length > 0 &&
    !storageKey.startsWith(SCOPED_KEY_PREFIX)
  ) {
    try {
      const stream = await storage.createReadStream(storageKey);
      await pipeline(stream, createWriteStream(mediaPath));
      return;
    } catch (error) {
      // The acquisition service records the key even when its upload failed,
      // so a persisted key does not guarantee the object exists. Remove any
      // partially-written file (yt-dlp skips existing outputs), then fall
      // through to yt-dlp when configured; otherwise surface an actionable
      // failure.
      await unlink(mediaPath).catch(() => undefined);
      if (deps.ytdlp === undefined) {
        throw new UnrecoverableError(
          `Source media object ${storageKey} is unreadable and yt-dlp is not configured: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  if (deps.ytdlp === undefined) {
    throw new UnrecoverableError(
      "Source media is not in storage and yt-dlp is not configured for scoped acquisition",
    );
  }
  const endSeconds =
    typeof source.duration === "number" && source.duration > 0
      ? Math.ceil(source.duration)
      : MAX_SECTION_SECONDS;
  await deps.ytdlp.downloadSection(source.youtubeUrl, 0, endSeconds, mediaPath);
}

/**
 * Stage 04 handler (docs/PIPELINE-SPECIFICATION.md §6). Idempotent under
 * at-least-once queue delivery: an existing ContentMap for the source short-
 * circuits, and the `@@unique([projectSourceId, version])` constraint catches
 * the concurrent-delivery race (the loser treats P2002 as success).
 *
 * Exported for direct invocation in tests — the BullMQ Worker below is a thin
 * wrapper that classifies failures as transient (retry) or unrecoverable.
 */
export async function processTranscriptionJob(
  deps: TranscriptionDeps,
  rawData: unknown,
): Promise<void> {
  assertPayload(rawData);
  const { projectId, sourceId } = rawData;
  const logger = new Logger("ContentUnderstandingWorker");

  const source = await deps.prisma.projectSource.findUnique({ where: { id: sourceId } });
  if (!source || source.projectId !== projectId) {
    throw new UnrecoverableError(`Source ${sourceId} not found for project ${projectId}`);
  }

  const existing = await deps.prisma.contentMap.findFirst({
    where: { projectSourceId: sourceId },
    select: { id: true, version: true },
  });
  if (existing) {
    logger.log(`ContentMap v${existing.version} already exists for source ${sourceId} — skipping`);
    return;
  }

  if (!deps.provider.isAvailable()) {
    throw new UnrecoverableError(
      "ASR provider is not configured: set ASR_API_KEY (optionally ASR_API_URL / ASR_MODEL) and retry",
    );
  }

  await mkdir(TMP_DIR, { recursive: true });
  const stamp = randomUUID();
  const mediaPath = join(TMP_DIR, `${sourceId}-${stamp}.mp4`);
  const wavPath = join(TMP_DIR, `${sourceId}-${stamp}.wav`);

  try {
    await acquireMedia(deps, source, mediaPath);
    await deps.ffmpeg.extractAudioForTranscription(mediaPath, wavPath);

    const outcome = await deps.provider.transcribe({ audioPath: wavPath });

    try {
      await deps.prisma.contentMap.create({
        data: {
          projectId,
          projectSourceId: sourceId,
          version: 1,
          provider: outcome.provider,
          model: outcome.model,
          language: outcome.language ?? null,
          segments: outcome.segments,
          provenanceJson: {
            provider: outcome.provider,
            model: outcome.model,
            segmentCount: outcome.segments.length,
            ...(outcome.language !== undefined ? { language: outcome.language } : {}),
            extractedAt: new Date().toISOString(),
          },
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        logger.log(`ContentMap for source ${sourceId} was persisted concurrently — treating as done`);
        return;
      }
      throw error;
    }

    logger.log(
      `Persisted ContentMap for source ${sourceId} (${outcome.segments.length} segments, ${outcome.provider}/${outcome.model})`,
    );
  } finally {
    await Promise.all(
      [mediaPath, wavPath].map((path) => unlink(path).catch(() => undefined)),
    );
  }
}

export function createContentUnderstandingWorker(deps: TranscriptionDeps): Worker {
  const logger = new Logger("ContentUnderstandingWorker");
  const parsedConcurrency = parseInt(process.env.CONTENT_WORKER_CONCURRENCY || "2", 10);
  const concurrency = Number.isFinite(parsedConcurrency) && parsedConcurrency > 0 ? parsedConcurrency : 2;

  const worker = new Worker(
    QueueName.CONTENT_UNDERSTANDING,
    async (bullJob: BullMQJob<unknown>) => {
      try {
        await processTranscriptionJob(deps, bullJob.data);
      } catch (error) {
        // Permanent failures (unavailable provider, contract violations) must
        // not burn retry attempts; transient ones keep the queue's backoff.
        if (error instanceof TranscriptionError && !error.transient) {
          throw new UnrecoverableError(error.message);
        }
        throw error;
      }
    },
    { connection: connectionOptions, concurrency },
  );

  worker.on("failed", (job, err) => {
    logger.error(`Transcription job ${job?.id} failed: ${err.message}`);
  });

  worker.on("ready", () => {
    logger.log("Content understanding worker ready");
  });

  return worker;
}
