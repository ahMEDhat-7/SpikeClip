import { Logger } from "@nestjs/common";
import { Job as BullMQJob, UnrecoverableError, Worker } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { RedisService } from "../redis/redis.service";
import { publishProgress } from "../redis/progress-publisher";
import { createSceneGenerationServiceForWorker } from "../../application/services/scene-generation.module";
import { isSceneGenerationJobContract } from "./queue-payload-contracts";
import { parseWorkerConcurrency } from "./worker-classes";

interface SceneGenerationJobData {
  sourceId: string;
  projectId: string;
  userId: string;
}

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

/**
 * B4 — single discovery implementation.
 *
 * This worker previously carried its OWN copy of the heatmap/fallback
 * discovery logic (~160 lines) while `SceneGenerationService` implemented a
 * richer version (adding transcript-driven semantic candidates, FR-008) — a
 * split brain where the HTTP analyze path and the queue path could disagree.
 * It now delegates to the same service the HTTP API and the pipeline's
 * `scene-generation` stage use.
 *
 * Failure semantics are preserved deliberately: the service records the
 * actionable failure on the source (`sourceStatus: "error"`), the job
 * completes without throwing, and BullMQ does NOT retry — retrying discovery
 * after partial candidate persistence would append duplicate scenes.
 */
export function createSceneGenerationWorker(
  prisma: PrismaService,
  redis: RedisService,
): Worker {
  const logger = new Logger("SceneGenerationWorker");
  const service = createSceneGenerationServiceForWorker(prisma, redis);

  const worker = new Worker(
    "scene-generation",
    async (bullJob: BullMQJob<unknown>) => {
      if (!isSceneGenerationJobContract(bullJob.data)) {
        throw new UnrecoverableError("Invalid scene-generation queue payload.");
      }
      const { sourceId, projectId, userId } = bullJob.data as SceneGenerationJobData;
      const progressChannel = `progress:scene:${sourceId}`;
      logger.log(`Processing scene generation for source ${sourceId}`);

      try {
        publishProgress(progressChannel, { jobId: sourceId, progress: 5, step: "fetching_metadata" });
        publishProgress(progressChannel, { jobId: sourceId, progress: 50, step: "analyzing_retention" });

        const result = await service.generateScenes(projectId, sourceId, userId);

        if (result.sourceStatus === "error") {
          // No discovery strategy produced candidates — already recorded on
          // the source row by the service with an actionable message.
          publishProgress(progressChannel, { jobId: sourceId, progress: 0, step: "failed" });
          logger.warn(`Scene generation for source ${sourceId} produced no candidates`);
          return;
        }

        publishProgress(progressChannel, { jobId: sourceId, progress: 100, step: "completed" });
        logger.log(`Generated ${result.sceneCount} scenes for source ${sourceId}`);
      } catch (error) {
        // The service has already persisted `sourceStatus: "error"` + a
        // sanitized message on the source; mirror the legacy semantics of
        // completing the job (no retry → no duplicate candidates).
        const raw = error instanceof Error ? error.message : "Unknown error";
        const message = raw
          .replace(/\/[^\s:]+/g, "[path]")
          .replace(/(?:password|secret|token|key)[=:]\S+/gi, "[redacted]")
          .slice(0, 200);
        logger.error(`Scene generation for source ${sourceId} failed: ${message}`);
        publishProgress(progressChannel, { jobId: sourceId, progress: 0, step: "failed" });
      }
    },
    {
      connection: connectionOptions,
      concurrency: parseWorkerConcurrency(process.env.SCENE_WORKER_CONCURRENCY, 3),
    }
  );

  worker.on("failed", (job, err) => {
    logger.error(`Scene generation job ${job?.id} failed: ${err.message}`);
  });

  worker.on("ready", () => {
    logger.log("Scene generation worker ready");
  });

  return worker;
}
