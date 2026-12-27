import { Logger } from "@nestjs/common";
import { Worker } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { ConfigService } from "@nestjs/config";
import { RedisService } from "../redis/redis.service";
import { AuthService } from "../auth/auth.service";
import { StorageService } from "../storage/storage.interface";
import { FfmpegService } from "../external/ffmpeg.service";
import { createHeatmapWorker } from "./heatmap.worker";
import { createClipWorker } from "./clip.worker";
import { createSourceWorker } from "./source.worker";
import { createSceneGenerationWorker } from "./scene-generation.worker";
import { createProjectExportWorker } from "./project-export.worker";
import { createContentUnderstandingWorker } from "./content-understanding.worker";
import { createExportPackageWorker } from "./export-package.worker";
import { createPipelineWorker, recoverPipelineRuns, type PipelineWorkerHandle } from "./pipeline.worker";
import { createRetentionWorker, type StartedRetentionWorker } from "./retention.worker";
import { OpenAiCompatibleTranscriptionProvider } from "../external/transcription/openai-compatible-transcription.provider";
import { createSceneGenerationServiceForWorker } from "../../application/services/scene-generation.module";
import { createRenderWorker, type StartedRenderWorker } from "../render/render.worker";
import { closeProgressPublisher } from "../redis/progress-publisher";
import {
  allWorkerClasses,
  parseWorkerClasses,
  WORKER_CLASS_PROFILES,
  type WorkerClass,
  type WorkerKey,
} from "./worker-classes";

const logger = new Logger("Workers");

let heatmapWorker: Worker | null = null;
let clipWorker: Worker | null = null;
let sourceWorker: Worker | null = null;
let sceneGenerationWorker: Worker | null = null;
let projectExportWorker: Worker | null = null;
let contentUnderstandingWorker: Worker | null = null;
let exportPackageWorker: Worker | null = null;
// S-B pipeline stage orchestrator (network class).
let pipelineWorker: PipelineWorkerHandle | null = null;
// C3b retention sweep (PRD §16): worker + its scheduler queue, closed together.
let retentionWorker: StartedRetentionWorker | null = null;
// M1-08 render worker (D-R06): additive. May be null when the DB-backed
// global slot cannot be configured (fail-closed) — that must NOT block
// the legacy workers, which is why it is started in its own try/catch.
let renderWorker: StartedRenderWorker | null = null;
let youtubeQuotaRedis: RedisService | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let isShuttingDown = false;
/** Workload classes this process runs (B8); fixed for the process lifetime. */
let enabledClasses: WorkerClass[] = allWorkerClasses();

/** Is a worker key part of any enabled class? */
function isEnabled(key: WorkerKey): boolean {
  return enabledClasses.some((cls) => WORKER_CLASS_PROFILES[cls].workers.includes(key));
}

function tryStartWorkers(
  prisma: PrismaService,
  authService: AuthService,
  storage: StorageService,
  ffmpeg?: FfmpegService
): boolean {
  try {
    if ((isEnabled("sceneGeneration") || isEnabled("pipeline")) && !youtubeQuotaRedis) {\n      youtubeQuotaRedis = new RedisService(new ConfigService());\n    }\n    // B8: only the workers whose class is enabled start here. Classes are
    // process-level placement (a render container never constructs ASR or
    // packaging workers), so a disabled class costs nothing at runtime.
    if (isEnabled("heatmap")) heatmapWorker = createHeatmapWorker(prisma, authService);
    if (isEnabled("clip")) clipWorker = createClipWorker(prisma, storage, ffmpeg);
    if (isEnabled("source")) sourceWorker = createSourceWorker(prisma);
    if (isEnabled("sceneGeneration")) {
      sceneGenerationWorker = createSceneGenerationWorker(prisma, youtubeQuotaRedis!);
    }
    if (isEnabled("projectExport")) {
      projectExportWorker = createProjectExportWorker(prisma, storage);
    }
    // Stage 04 content understanding: same provider class the HTTP module
    // injects (env-configured), constructed here because workers are started
    // outside the Nest DI container.
    if (isEnabled("contentUnderstanding")) {
      contentUnderstandingWorker = createContentUnderstandingWorker({
        prisma,
        provider: new OpenAiCompatibleTranscriptionProvider(),
        ffmpeg: ffmpeg ?? new FfmpegService(),
        storage,
      });
    }
    if (isEnabled("exportPackage")) {
      exportPackageWorker = createExportPackageWorker({ prisma, storage });
    }
    if (isEnabled("pipeline")) {
      pipelineWorker = createPipelineWorker({
        prisma,
        storage,
        ffmpeg: ffmpeg ?? new FfmpegService(),
        transcription: new OpenAiCompatibleTranscriptionProvider(),
        sceneGeneration: createSceneGenerationServiceForWorker(prisma, youtubeQuotaRedis!),
      });
      // AC-15 recovery: fire-and-forget so a Redis/DB blip during recovery
      // cannot block the other workers — a failure is logged and retried by
      // the next process start (recovery is idempotent).
      void recoverPipelineRuns(prisma).catch((error: unknown) => {
        logger.error("Pipeline run recovery failed (will retry on restart):", error);
      });
    }
    if (isEnabled("retention")) {
      retentionWorker = createRetentionWorker({ prisma, storage });
    }
    logger.log(`Workers started (classes: ${enabledClasses.join(", ")})`);
    return true;
  } catch (error) {
    logger.error("Failed to start workers:", error);
    return false;
  }
}

/**
 * Start the M1-08 render worker independently (D-R06): a render-worker
 * startup failure is logged but never prevents the legacy workers that
 * already started. A null policy (slotDatabaseUrl unset) is a normal,
 * fail-closed condition, not an error.
 */
function tryStartRenderWorker(prisma: PrismaService, storage: StorageService): void {
  try {
    const started = createRenderWorker(prisma, storage);
    if (started === null) {
      logger.warn("Render worker not started (slot not configured) — legacy workers continue.");
      return;
    }
    renderWorker = started;
    logger.log("Render worker started");
  } catch (error) {
    logger.error("Failed to start render worker (legacy workers unaffected):", error);
  }
}

export function startWorkers(
  prisma: PrismaService,
  authService: AuthService,
  storage: StorageService,
  ffmpeg?: FfmpegService,
  options?: { classes?: readonly WorkerClass[] }
): void {
  isShuttingDown = false;
  // Explicit classes (tests, future orchestrators) win over the env; a
  // malformed WORKER_CLASSES throws here so a typo can never silently
  // disable workers in production.
  enabledClasses = options?.classes
    ? [...options.classes]
    : parseWorkerClasses(process.env.WORKER_CLASSES);

  if (enabledClasses.length === 0) {
    logger.log("No worker classes enabled (WORKER_CLASSES=none) — API-only process.");
    return;
  }

  if (!tryStartWorkers(prisma, authService, storage, ffmpeg)) {
    // Retry every 10 seconds until Redis is available
    scheduleReconnect(prisma, authService, storage, ffmpeg);
  }
  // Render worker is additive and non-fatal: start it regardless of the
  // legacy outcome, in its own isolation — but only when its class runs here.
  if (enabledClasses.includes("render")) {
    tryStartRenderWorker(prisma, storage);
  } else {
    logger.log("Render class not enabled in this process — render queue left to other replicas.");
  }
}

function scheduleReconnect(
  prisma: PrismaService,
  authService: AuthService,
  storage: StorageService,
  ffmpeg?: FfmpegService
): void {
  if (isShuttingDown) return;

  reconnectTimer = setTimeout(() => {
    if (isShuttingDown) return;
    logger.warn("Attempting worker reconnect...");
    if (tryStartWorkers(prisma, authService, storage, ffmpeg)) {
      logger.log("Workers reconnected successfully");
      if (enabledClasses.includes("render")) tryStartRenderWorker(prisma, storage);
    } else {
      scheduleReconnect(prisma, authService, storage, ffmpeg);
    }
  }, 10_000);
}

export async function stopWorkers(): Promise<void> {
  isShuttingDown = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (heatmapWorker) {
    await heatmapWorker.close();
    heatmapWorker = null;
  }
  if (clipWorker) {
    await clipWorker.close();
    clipWorker = null;
  }
  if (sourceWorker) {
    await sourceWorker.close();
    sourceWorker = null;
  }
  if (sceneGenerationWorker) {
    await sceneGenerationWorker.close();
    sceneGenerationWorker = null;
  }
  if (projectExportWorker) {
    await projectExportWorker.close();
    projectExportWorker = null;
  }
  if (contentUnderstandingWorker) {
    await contentUnderstandingWorker.close();
    contentUnderstandingWorker = null;
  }
  if (exportPackageWorker) {
    await exportPackageWorker.close();
    exportPackageWorker = null;
  }
  if (pipelineWorker) {
    try {
      await pipelineWorker.close();
    } catch (error) {
      logger.warn("Pipeline worker close error (continuing shutdown):", error);
    }
    pipelineWorker = null;
  }
  if (retentionWorker) {
    // Best-effort per handle (mirrors render): one close failure must not
    // block the rest of the shutdown.
    try {
      await retentionWorker.close();
    } catch (error) {
      logger.warn("Retention worker close error (continuing shutdown):", error);
    }
    retentionWorker = null;
  }
  if (renderWorker) {
    // Close the BullMQ worker + queue, then the slot client's dedicated
    // DB pool (D-R03). Best-effort per handle so one failure cannot
    // block the rest of the shutdown.
    try {
      await renderWorker.close();
    } catch (error) {
      logger.warn("Render worker close error (continuing shutdown):", error);
    }
    renderWorker = null;
  }
  await closeProgressPublisher();
  if (youtubeQuotaRedis) {
    await youtubeQuotaRedis.disconnect().catch((error: unknown) => logger.warn(`YouTube quota Redis close failed: ${error}`));
    youtubeQuotaRedis = null;
  }
  logger.log("All workers stopped");
}
