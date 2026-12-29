import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Queue, Worker, Job } from "bullmq";
import { QueueName } from "@spikeclip/shared";
import { QueueService, ExportJobConfig, ProjectExportJobData, TranscriptionJobData, ExportPackageJobData, StageJobOptions } from "../../domain/services/queue";

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

const JOB_CLEANUP = {
  removeOnComplete: { age: 3600, count: 100 },
  removeOnFail: { age: 86400, count: 50 },
};

@Injectable()
export class BullMQQueueService implements QueueService, OnModuleDestroy {
  private readonly logger = new Logger(BullMQQueueService.name);
  private readonly analysisQueue: Queue;
  private readonly exportQueue: Queue;
  private readonly sourceQueue: Queue;
  private readonly sceneGenerationQueue: Queue;
  private readonly projectExportQueue: Queue;
  private readonly contentUnderstandingQueue: Queue;
  private readonly exportPackageQueue: Queue;
  private readonly pipelineQueue: Queue;

  constructor() {
    this.analysisQueue = new Queue("analysis", { connection: connectionOptions });
    this.exportQueue = new Queue("export", { connection: connectionOptions });
    this.sourceQueue = new Queue("source", { connection: connectionOptions });
    this.sceneGenerationQueue = new Queue("scene-generation", { connection: connectionOptions });
    this.projectExportQueue = new Queue("project-export", { connection: connectionOptions });
    this.contentUnderstandingQueue = new Queue("content-understanding", { connection: connectionOptions });
    this.exportPackageQueue = new Queue(QueueName.EXPORT_PACKAGE, { connection: connectionOptions });
    this.pipelineQueue = new Queue(QueueName.PIPELINE, { connection: connectionOptions });
    this.logger.log("Queues initialized");
  }

  async addAnalysisJob(
    jobId: string,
    data: { url: string; userId: string }
  ): Promise<void> {
    await this.analysisQueue.add("process", { ...data, jobId }, {
      jobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      ...JOB_CLEANUP,
    });
  }

  async addExportJob(
    jobId: string,
    data: ExportJobConfig,
    dependsOn?: string
  ): Promise<void> {
    const opts: Record<string, unknown> = {
      jobId: `export-${jobId}-${data.sceneIndex}-${randomUUID().slice(0, 8)}`,
      attempts: 2,
      backoff: { type: "exponential", delay: 10000 },
      ...JOB_CLEANUP,
    };
    if (dependsOn) {
      opts.dependencies = [dependsOn];
    }
    await this.exportQueue.add("export-clip", { ...data, jobId }, opts);
  }

  async addSourceJob(
    jobId: string,
    data: { userId: string; start: number; end: number }
  ): Promise<string> {
    const bullJobId = `source-${jobId}`;
    await this.sourceQueue.add("prepare-source", { ...data, jobId }, {
      jobId: bullJobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      ...JOB_CLEANUP,
    });
    return bullJobId;
  }

  async addSceneGenerationJob(
    data: { sourceId: string; projectId: string; userId: string }
  ): Promise<string> {
    const bullJobId = `scene-${data.sourceId}-${randomUUID().slice(0, 8)}`;
    await this.sceneGenerationQueue.add("generate-scenes", data, {
      jobId: bullJobId,
      attempts: 2,
      backoff: { type: "exponential", delay: 5000 },
      ...JOB_CLEANUP,
    });
    return bullJobId;
  }

  async addProjectExportJob(data: ProjectExportJobData): Promise<string> {
    const bullJobId = `proj-export-${data.clipId}-${randomUUID().slice(0, 8)}`;
    await this.projectExportQueue.add("export-clip", data, {
      jobId: bullJobId,
      attempts: 2,
      backoff: { type: "exponential", delay: 10000 },
      ...JOB_CLEANUP,
    });
    return bullJobId;
  }

  async addTranscriptionJob(data: TranscriptionJobData): Promise<string> {
    // Unique id per request: BullMQ's jobId semantics would silently drop a
    // re-request while a failed job with a deterministic id lingers. Duplicate
    // ASR spend is prevented one level down — the worker skips when a
    // ContentMap already exists, and the @@unique constraint absorbs the
    // concurrent-delivery race (P2002 = someone else persisted it first).
    const bullJobId = `transcribe-${data.sourceId}-${randomUUID().slice(0, 8)}`;
    await this.contentUnderstandingQueue.add("transcribe-source", data, {
      jobId: bullJobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      ...JOB_CLEANUP,
    });
    return bullJobId;
  }

  async addExportPackageJob(data: ExportPackageJobData): Promise<string> {
    // Unique id per request (same rationale as transcription): a deterministic
    // id would silently drop a re-request while a failed job lingers. The
    // worker is idempotent instead — a package already `ready` is skipped.
    const bullJobId = `exportpkg-${data.exportId}-${randomUUID().slice(0, 8)}`;
    await this.exportPackageQueue.add("build-package", data, {
      jobId: bullJobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      ...JOB_CLEANUP,
    });
    return bullJobId;
  }

  /**
   * S-B: pass-through to the `pipeline` queue. jobId/attempts/backoff are
   * owned by the orchestrator so the same (run, stage) can never stack a
   * second job while one is pending.
   */
  async addPipelineStage(
    data: { schemaVersion: 1; runId: string; stage: string },
    opts?: StageJobOptions
  ): Promise<void> {
    await this.pipelineQueue.add("stage", data, {
      removeOnComplete: { age: 3600, count: 100 },
      removeOnFail: { age: 86_400, count: 100 },
      ...opts,
    });
  }

  createWorker(
    queueName: string,
    processor: (jobData: Record<string, unknown>) => Promise<void>
  ): Worker {
    const worker = new Worker(
      queueName,
      async (job) => {
        this.logger.log(`Processing ${queueName} job ${job.id}`);
        await processor(job.data);
        this.logger.log(`Completed ${queueName} job ${job.id}`);
      },
      { connection: connectionOptions }
    );

    worker.on("failed", (job, err) => {
      this.logger.error(`Job ${job?.id} failed: ${err.message}`);
    });

    return worker;
  }

  async getJobCounts(): Promise<{
    analysis: { waiting: number; active: number; completed: number; failed: number };
    export: { waiting: number; active: number; completed: number; failed: number };
    source: { waiting: number; active: number; completed: number; failed: number };
  }> {
    const [analysis, exp, source] = await Promise.all([
      this.analysisQueue.getJobCounts("waiting", "active", "completed", "failed"),
      this.exportQueue.getJobCounts("waiting", "active", "completed", "failed"),
      this.sourceQueue.getJobCounts("waiting", "active", "completed", "failed"),
    ]);
    return {
      analysis: analysis as any,
      export: exp as any,
      source: source as any,
    };
  }

  /**
   * C5: every queue this service constructs, for the /api/metrics scrape.
   * Fails soft per queue — a Redis blip on one queue must not take the whole
   * metrics endpoint down (the scrape keeps the last gauge value instead).
   */
  async getAllJobCounts(): Promise<
    Record<string, { waiting: number; active: number; completed: number; failed: number }>
  > {
    const queues: Record<string, Queue> = {
      [QueueName.ANALYSIS]: this.analysisQueue,
      [QueueName.EXPORT]: this.exportQueue,
      [QueueName.SOURCE]: this.sourceQueue,
      [QueueName.SCENE_GENERATION]: this.sceneGenerationQueue,
      [QueueName.PROJECT_EXPORT]: this.projectExportQueue,
      [QueueName.CONTENT_UNDERSTANDING]: this.contentUnderstandingQueue,
      [QueueName.EXPORT_PACKAGE]: this.exportPackageQueue,
      [QueueName.PIPELINE]: this.pipelineQueue,
    };
    const results = await Promise.allSettled(
      Object.entries(queues).map(async ([name, queue]) => {
        const counts = (await queue.getJobCounts(
          "waiting",
          "active",
          "completed",
          "failed"
        )) as { waiting: number; active: number; completed: number; failed: number };
        return [name, counts] as const;
      })
    );
    const out: Record<string, { waiting: number; active: number; completed: number; failed: number }> = {};
    for (const result of results) {
      if (result.status === "fulfilled") {
        out[result.value[0]] = result.value[1];
      } else {
        this.logger.warn(`getAllJobCounts: skipping queue after error: ${result.reason}`);
      }
    }
    return out;
  }

  async onModuleDestroy() {
    try {
      await this.analysisQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close analysis queue: ${err}`);
    }
    try {
      await this.exportQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close export queue: ${err}`);
    }
    try {
      await this.sourceQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close source queue: ${err}`);
    }
    try {
      await this.sceneGenerationQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close scene generation queue: ${err}`);
    }
    try {
      await this.projectExportQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close project export queue: ${err}`);
    }
    try {
      await this.contentUnderstandingQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close content understanding queue: ${err}`);
    }
    try {
      await this.exportPackageQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close export package queue: ${err}`);
    }
    try {
      await this.pipelineQueue.close();
    } catch (err) {
      this.logger.error(`Failed to close pipeline queue: ${err}`);
    }
  }
}
