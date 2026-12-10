/**
 * M1-08 render worker (D-R06): additive, function-wired — the same style
 * as the legacy workers in `../workers/` (module-level factory returned
 * to `workers/index.ts`), NOT a Nest provider. `main.ts` already resolves
 * `PrismaService`/storage from the app context and passes them to
 * `startWorkers`; the v1 REST surface (M1-10) registers the producer.
 *
 * Queue contract (`QueueName.RENDER` = "render"):
 *   payload  — `{ jobId: string }` (the `RenderJob` row id; nothing else
 *              — the worker re-reads the row and refuses stale/foreign
 *              deliveries through the claim CAS);
 *   attempts — the render attempt budget lives in the DB row
 *              (`RenderJob.attempt`/`maxAttempts`), so BullMQ gets a
 *              single delivery per processing pass and explicit
 *              re-enqueue (no native `attempts>1`, which would double-
 *              count against the row's own CAS budget).
 */
import { Logger } from "@nestjs/common";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { Job as BullMQJob, Queue, Worker } from "bullmq";
import { QueueName } from "@spikeclip/shared";
import { PrismaClient } from "@prisma/client";
import type { PrismaService } from "../database/prisma.service";
import { PrismaRenderJobRepository } from "../database/edit-document/prisma-render-job.repository";
import { PrismaEditRevisionRepository } from "../database/edit-document/prisma-edit-revision.repository";
import { PrismaMediaAssetRepository } from "../database/edit-document/prisma-media-asset.repository";
import { PrismaArtifactRepository } from "../database/edit-document/prisma-artifact.repository";
import { StagedMediaAssetService } from "../database/edit-document/staged-media-asset.service";
import { StorageService } from "../storage/storage.interface";
import { loadRenderPolicy, type RenderPolicy } from "./render-config";
import { RenderGlobalSlot } from "./global-render-slot.service";
import { processRenderJob, type RenderWorkerDeps } from "./render-processor";

/** Module-level connection options (legacy queue workers use the same shape). */
export const renderConnectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379", 10),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

interface RenderJobPayload {
  readonly jobId: string;
}

export interface StartedRenderWorker {
  readonly worker: Worker<RenderJobPayload>;
  readonly queue: Queue<RenderJobPayload>;
  /** Dedicated slot-client pool (D-R03 connection isolation). */
  readonly slotClient: PrismaClient;
  readonly close: () => Promise<void>;
}

/**
 * Build the render Queue (producer handle; kept so the worker owns
 * re-enqueue) plus the Worker (consumer) in one factory so both share
 * connection options and are closed together.
 *
 * `policy`/`slotClient` are injectable for tests (short TTLs, a
 * in-memory-equivalent policy override, a stub client).
 */
export function buildRenderQueueAndWorker(
  prisma: PrismaService,
  storage: StorageService,
  policy: RenderPolicy,
  slotClient?: PrismaClient,
): StartedRenderWorker | null {
  if (policy.slotDatabaseUrl === null) {
    // Fail closed: without a dedicated slot connection the cross-replica
    // cap cannot be enforced (TECH-09) — the worker must not start.
    Logger.log("Render worker disabled: slotDatabaseUrl not configured (fail-closed).", "RenderWorker");
    return null;
  }

  const slotClientToUse =
    slotClient ?? new PrismaClient({ datasources: { db: { url: policy.slotDatabaseUrl } } });

  const jobs = new PrismaRenderJobRepository(prisma);
  const revisions = new PrismaEditRevisionRepository(prisma);
  const mediaAssets = new PrismaMediaAssetRepository(prisma);
  const artifacts = new PrismaArtifactRepository(prisma);
  const staged = new StagedMediaAssetService(prisma, storage, mediaAssets, artifacts);
  const slot = new RenderGlobalSlot(slotClientToUse, policy);

  const queue = new Queue<RenderJobPayload>(QueueName.RENDER, {
    connection: renderConnectionOptions,
    defaultJobOptions: {
      // One BullMQ delivery per processing pass; retry budget is the DB
      // row (see module doc). removeOnComplete/Keep legacy retention.
      removeOnComplete: { age: 3600, count: 100 },
      removeOnFail: { age: 86400, count: 50 },
    },
  });

  const workerId = `${hostname()}.${process.pid}.${randomUUID().slice(0, 8)}`;
  const logger = new Logger("RenderWorker");

  const deps: RenderWorkerDeps = {
    jobs,
    revisions,
    mediaAssets,
    staged,
    storage,
    policy,
    slot,
    requeue: async (jobId, delayMs) => {
      // Fresh BullMQ id: the original delivery is already terminal
      // (completed by the processor returning "requeued"), so a new id
      // is correct and keeps the failed-jobs list clean.
      await queue.add("render", { jobId }, {
        jobId: `deliver-${Date.now()}-${randomUUID().slice(0, 8)}`,
        delay: delayMs,
      });
    },
    workerId,
  };

  const worker = new Worker<RenderJobPayload>(
    QueueName.RENDER,
    async (bullJob: BullMQJob<RenderJobPayload>) => {
      const { jobId } = bullJob.data;
      logger.log(`Processing render job ${jobId}`);
      try {
        // processRenderJob classifies every render failure itself (the
        // closed §14.1 enum) and returns a classified outcome. It only
        // THROWS on true infrastructure faults (DB/Redis down mid-run,
        // unexpected error) — the D-R02 "infra retry" class.
        const result = await processRenderJob(jobId, deps);
        logger.log(`Render job ${jobId} → ${result}`);
      } catch (e) {
        // Infra fault (D-R02 "infra retry" class): the row is left in
        // whatever state its last CAS set it to. We decide the retry
        // delay from that state and NEVER invent a terminal state:
        //   - `queued`            → retry soon (the row was unclaimed).
        //   - `running` (ours)    → the lease is live-but-unheartbeat;
        //                           wait out the TTL so the next claim
        //                           CAS takes the expired-lease reclaim
        //                           (queued + attempt + 1, or terminal
        //                           `interrupted` when the budget is
        //                           spent — the authoritative accounting).
        //   - terminal            → nothing to do; the row is settled.
        const row = await jobs.findForWorker(jobId);
        const terminal =
          row !== null &&
          (row.status === "completed" ||
            row.status === "completed_with_warnings" ||
            row.status === "failed" ||
            row.status === "cancelled" ||
            row.status === "interrupted");
        if (!terminal) {
          const delayMs = row?.status === "running" ? policy.leaseTtlMs + 1_000 : 2_000;
          logger.error(
            `Render job ${jobId} infra fault (row ${row?.status ?? "gone"}): ` +
              `${e instanceof Error ? e.message : String(e)} — re-enqueue in ${delayMs} ms`,
          );
          try {
            await deps.requeue(jobId, delayMs);
          } catch (requeueErr) {
            // Re-enqueue failed (Redis down): the lease will either expire
            // and the row will be reclaimed, or stays `queued` for another
            // delivery. We log and do not crash the worker loop.
            logger.error(
              `Render job ${jobId} re-enqueue failed: ${
                requeueErr instanceof Error ? requeueErr.message : String(requeueErr)
              }`,
            );
          }
        } else {
          logger.warn(
            `Render job ${jobId} infra fault but row already ${row.status} — no re-enqueue`,
          );
        }
      }
      void bullJob;
    },
    {
      connection: renderConnectionOptions,
      // OD-4: in-process render concurrency = 1 (TECH-09). The
      // cross-replica bound is the DB slot, not this number.
      concurrency: 1,
    },
  );

  const close = async (): Promise<void> => {
    await worker.close();
    await queue.close();
    await slotClientToUse.$disconnect();
  };

  return { worker, queue, slotClient: slotClientToUse, close };
}

/**
 * Factory consumed by `workers/index.ts` (additive; a render-worker
 * startup failure must not block the legacy workers). Returns null when
 * the slot cannot be configured (fail-closed, D-R05/R03).
 */
export function createRenderWorker(
  prisma: PrismaService,
  storage: StorageService,
): StartedRenderWorker | null {
  const policy = loadRenderPolicy();
  return buildRenderQueueAndWorker(prisma, storage, policy);
}

