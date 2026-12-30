import { Logger } from "@nestjs/common";
import { Job as BullMQJob, UnrecoverableError, Worker } from "bullmq";
import { PrismaService } from "../database/prisma.service";
import { QueueName, JobStatus } from "@spikeclip/shared";
import { publishJobProgress } from "../redis/progress-publisher";
import { isSourceJobContract } from "./queue-payload-contracts";
import { parseWorkerConcurrency } from "./worker-classes";

interface SourceJobData {
  jobId: string;
  userId: string;
  start: number;
  end: number;
}

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

/**
 * Legacy URL-only source queue is intentionally fail-closed. YouTube APIs
 * expose metadata, not media streams; the supported acquisition route is the
 * project source flow with an explicit rights confirmation and original-media
 * upload. This worker must never download a watch URL or create fake storage
 * keys.
 */
export function createSourceWorker(prisma: PrismaService): Worker {
  const logger = new Logger("SourceWorker");
  return new Worker(
    QueueName.SOURCE,
    async (bullJob: BullMQJob<unknown>) => {
      if (!isSourceJobContract(bullJob.data)) {
        throw new UnrecoverableError("Invalid source queue payload.");
      }
      const { jobId } = bullJob.data as SourceJobData;
      const message =
        "URL-only media acquisition is no longer supported. Create a project source, confirm processing rights, and upload the original video before running the pipeline.";
      logger.warn(`Rejecting legacy source job ${jobId}: authorized media upload is required`);
      await prisma.job.update({
        where: { id: jobId },
        data: { status: JobStatus.FAILED, errorMessage: message, completedAt: new Date() },
      });
      publishJobProgress(jobId, 0, "failed");
    },
    {
      connection: connectionOptions,
      concurrency: parseWorkerConcurrency(process.env.SOURCE_WORKER_CONCURRENCY, 2),
    },
  );
}
