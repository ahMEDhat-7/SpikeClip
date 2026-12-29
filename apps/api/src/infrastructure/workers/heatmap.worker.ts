import { Logger } from "@nestjs/common";
import { Job as BullMQJob, UnrecoverableError, Worker } from "bullmq";
import { extractTopScenes } from "@spikeclip/shared";
import { PrismaService } from "../database/prisma.service";
import { AuthService } from "../auth/auth.service";
import { Prisma } from "@prisma/client";
import { QueueName, JobStatus } from "@spikeclip/shared";
import { publishJobProgress } from "../redis/progress-publisher";
import { isHeatmapJobContract } from "./queue-payload-contracts";
import { parseWorkerConcurrency } from "./worker-classes";

interface HeatmapJobData {
  jobId: string;
  url: string;
  userId: string;
}

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

export function createHeatmapWorker(
  prisma: PrismaService,
  authService: AuthService,
): Worker {
  const logger = new Logger("HeatmapWorker");

  const worker = new Worker(
    QueueName.ANALYSIS,
    async (bullJob: BullMQJob<unknown>) => {
      if (!isHeatmapJobContract(bullJob.data)) {
        throw new UnrecoverableError("Invalid analysis queue payload.");
      }
      const { jobId, userId } = bullJob.data as HeatmapJobData;
      logger.log(`Processing heatmap for job ${jobId}`);

      try {
        await prisma.job.update({
          where: { id: jobId },
          data: { status: JobStatus.PROCESSING, startedAt: new Date(), progress: 0 },
        });

        publishJobProgress(jobId, 5, "fetching_metadata");

        // Use the creator-authorized Analytics retention report persisted at
        // job creation. Public metadata alone is never treated as retention data.
        const savedJob = await prisma.job.findUnique({
          where: { id: jobId },
          select: { heatmapData: true },
        });
        const heatmap = Array.isArray(savedJob?.heatmapData)
          ? savedJob.heatmapData as Array<{ start_time: number; end_time: number; value: number }>
          : [];

        publishJobProgress(jobId, 50, "analyzing_retention");

                if (!heatmap.length) {
          await authService.decrementAnalyses(userId).catch(() => {});

          await prisma.job.update({
            where: { id: jobId },
            data: { status: JobStatus.FAILED, errorMessage: "No heatmap data found for this video" },
          });

          publishJobProgress(jobId, 0, "failed");
          return;
        }

        publishJobProgress(jobId, 70, "extracting_scenes");

        const scenes = extractTopScenes(heatmap);

        publishJobProgress(jobId, 90, "saving_results");

        await prisma.job.update({
          where: { id: jobId },
          data: {
            status: JobStatus.COMPLETED,
            progress: 100,
            heatmapData: heatmap as unknown as Prisma.InputJsonValue,
            scenes: scenes as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });

        publishJobProgress(jobId, 100, "completed");

        logger.log(`Completed heatmap for job ${jobId}: ${scenes.length} scenes`);
      } catch (error) {
        const raw = error instanceof Error ? error.message : "Unknown error";
        const message = raw
          .replace(/\/[^\s:]+/g, "[path]")
          .replace(/(?:password|secret|token|key)[=:]\S+/gi, "[redacted]")
          .slice(0, 200);
        logger.error(`Heatmap job ${jobId} failed: ${message}`);

        const finalAttempt = bullJob.attemptsMade + 1 >= (bullJob.opts.attempts ?? 1);
        await prisma.job.update({
          where: { id: jobId },
          data: {
            status: finalAttempt ? JobStatus.FAILED : JobStatus.PROCESSING,
            errorMessage: finalAttempt ? message : "Temporary analysis failure. Retrying automatically.",
            ...(finalAttempt ? { completedAt: new Date() } : {}),
          },
        });

        if (finalAttempt) {
          // Failed analyses are not billable; only refund after the retry
          // budget is exhausted so a retry cannot double-credit the account.
          await authService.decrementAnalyses(userId).catch(() => {});
          publishJobProgress(jobId, 0, "failed");
        }
        // The queue is configured with bounded attempts/backoff. Swallowing
        // here would mark a failed analysis as successfully processed.
        throw error;
      }
    },
    {
      connection: connectionOptions,
      concurrency: parseWorkerConcurrency(process.env.HEATMAP_WORKER_CONCURRENCY, 5),
    }
  );

  worker.on("failed", (job, err) => {
    logger.error(`Job ${job?.id} failed: ${err.message}`);
  });

  worker.on("ready", () => {
    logger.log("Heatmap worker ready");
  });

  return worker;
}

