import { Logger } from "@nestjs/common";
import { Worker } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { AuthService } from "../auth/auth.service";
import { StorageService } from "../storage/storage.interface";
import { FfmpegService } from "../external/ffmpeg.service";
import { YtdlpService } from "../external/ytdlp.service";
import { createHeatmapWorker } from "./heatmap.worker";
import { createClipWorker } from "./clip.worker";
import { createSourceWorker } from "./source.worker";
import { createSceneGenerationWorker } from "./scene-generation.worker";
import { createProjectExportWorker } from "./project-export.worker";
import { createContentUnderstandingWorker } from "./content-understanding.worker";
import { createExportPackageWorker } from "./export-package.worker";
import { OpenAiCompatibleTranscriptionProvider } from "../external/transcription/openai-compatible-transcription.provider";
import { createRenderWorker, type StartedRenderWorker } from "../render/render.worker";
import { closeProgressPublisher } from "../redis/progress-publisher";

const logger = new Logger("Workers");

let heatmapWorker: Worker | null = null;
let clipWorker: Worker | null = null;
let sourceWorker: Worker | null = null;
let sceneGenerationWorker: Worker | null = null;
let projectExportWorker: Worker | null = null;
let contentUnderstandingWorker: Worker | null = null;
let exportPackageWorker: Worker | null = null;
// M1-08 render worker (D-R06): additive. May be null when the DB-backed
// global slot cannot be configured (fail-closed) — that must NOT block
// the legacy workers, which is why it is started in its own try/catch.
let renderWorker: StartedRenderWorker | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let isShuttingDown = false;

function tryStartWorkers(
  prisma: PrismaService,
  authService: AuthService,
  storage: StorageService,
  ffmpeg?: FfmpegService,
  ytdlp?: YtdlpService
): boolean {
  try {
    heatmapWorker = createHeatmapWorker(prisma, authService, ytdlp);
    clipWorker = createClipWorker(prisma, storage, ffmpeg, ytdlp);
    sourceWorker = createSourceWorker(prisma, ytdlp, storage);
    sceneGenerationWorker = createSceneGenerationWorker(prisma, ytdlp);
    projectExportWorker = createProjectExportWorker(prisma, storage, ytdlp);
    // Stage 04 content understanding: same provider class the HTTP module
    // injects (env-configured), constructed here because workers are started
    // outside the Nest DI container.
    contentUnderstandingWorker = createContentUnderstandingWorker({
      prisma,
      provider: new OpenAiCompatibleTranscriptionProvider(),
      ffmpeg: ffmpeg ?? new FfmpegService(),
      ytdlp,
      storage,
    });
    exportPackageWorker = createExportPackageWorker({ prisma, storage });
    logger.log("All workers started");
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
  ytdlp?: YtdlpService
): void {
  isShuttingDown = false;

  if (!tryStartWorkers(prisma, authService, storage, ffmpeg, ytdlp)) {
    // Retry every 10 seconds until Redis is available
    scheduleReconnect(prisma, authService, storage, ffmpeg, ytdlp);
  }
  // Render worker is additive and non-fatal: start it regardless of the
  // legacy outcome, in its own isolation.
  tryStartRenderWorker(prisma, storage);
}

function scheduleReconnect(
  prisma: PrismaService,
  authService: AuthService,
  storage: StorageService,
  ffmpeg?: FfmpegService,
  ytdlp?: YtdlpService
): void {
  if (isShuttingDown) return;

  reconnectTimer = setTimeout(() => {
    if (isShuttingDown) return;
    logger.warn("Attempting worker reconnect...");
    if (tryStartWorkers(prisma, authService, storage, ffmpeg, ytdlp)) {
      logger.log("Workers reconnected successfully");
      tryStartRenderWorker(prisma, storage);
    } else {
      scheduleReconnect(prisma, authService, storage, ffmpeg, ytdlp);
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
  logger.log("All workers stopped");
}
