/**
 * C3b — retention sweep worker (PRD §16 decision record, FR-019 hygiene).
 *
 * One queue (`retention`), one job = one daily purge pass, class `package`
 * (disk/storage bound, ARCHITECTURE.md §4). Long storage work never runs in
 * an HTTP request (AGENTS.md).
 *
 * Scheduling: the process that CONSUMES the sweep also owns its schedule —
 * `upsertJobScheduler` runs on the worker's `ready` event, so the schedule
 * is (re)created whenever the Redis connection comes up (including a Redis
 * that was down at boot) and a deployment without the package class never
 * piles up unconsumed repeatable jobs.
 *
 * The retention windows are parsed at module load: a malformed
 * `RETENTION_*_DAYS` fails startup immediately instead of silently keeping
 * deleted media forever.
 */
import { Logger } from "@nestjs/common";
import { Job as BullMQJob, Queue, Worker } from "bullmq";
import { QueueName } from "@spikeclip/shared";
import { PrismaService } from "../database/prisma.service";
import type { StorageService } from "../storage/storage.interface";
import { parseRetentionConfig } from "../retention/retention-config";
import { retentionRepoFor, runRetentionSweep, sanitizeRetentionError } from "../retention/retention-sweep";

/** Fail fast on a bad RETENTION_*_DAYS at process start (see header). */
const retentionConfig = parseRetentionConfig();

export const RETENTION_JOB_NAME = "retention-sweep";
export const RETENTION_SCHEDULE_ID = "daily-retention-sweep";
/** Daily at 04:17 UTC — off the midnight herd, easy for operators to remember. */
export const RETENTION_CRON_PATTERN = "17 4 * * *";

const connectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

export interface RetentionWorkerDeps {
  readonly prisma: PrismaService;
  readonly storage: StorageService;
}

export interface StartedRetentionWorker {
  readonly worker: Worker;
  readonly queue: Queue;
  close(): Promise<void>;
}

export function createRetentionWorker(deps: RetentionWorkerDeps): StartedRetentionWorker {
  const logger = new Logger("RetentionWorker");

  const worker = new Worker(
    QueueName.RETENTION,
    async (_job: BullMQJob) => {
      const result = await runRetentionSweep({
        repo: retentionRepoFor(deps.prisma),
        storage: deps.storage,
        config: retentionConfig,
        logger,
      });
      // A pass with failures is retried by the next daily sweep (record-level
      // bookkeeping already persisted `attempts`/`lastError`), so it succeeds
      // as a job — only a sweep that itself crashed should re-run.
      if (result.failures > 0) {
        logger.warn(`Retention sweep completed with ${result.failures} record failure(s) (will retry tomorrow)`);
      }
    },
    {
      connection: connectionOptions,
      concurrency: 1, // sequential purge; one pass a day is enough
    },
  );

  const queue = new Queue(QueueName.RETENTION, { connection: connectionOptions });

  // Idempotent: BullMQ replaces the existing schedule with the same id, so
  // re-running on every `ready` (reconnects included) is safe.
  worker.on("ready", () => {
    void queue
      .upsertJobScheduler(
        RETENTION_SCHEDULE_ID,
        { pattern: RETENTION_CRON_PATTERN },
        {
          name: RETENTION_JOB_NAME,
          opts: {
            removeOnComplete: { age: 604_800, count: 10 }, // keep 1 week of pass history
            removeOnFail: { age: 604_800, count: 10 },
          },
        },
      )
      .then(() => logger.log(`Daily retention sweep scheduled (${RETENTION_CRON_PATTERN} UTC)`))
      .catch((error: unknown) => {
        logger.error(`Failed to schedule the daily retention sweep: ${sanitizeRetentionError(error)}`);
      });
  });

  return {
    worker,
    queue,
    close: async () => {
      await worker.close();
      await queue.close();
    },
  };
}
