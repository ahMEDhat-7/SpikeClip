import { randomUUID } from "node:crypto";
import { Worker, Queue, UnrecoverableError, type Job } from "bullmq";
import {
  AUTO_STAGES,
  PipelineRunStatus,
  QueueName,
  StageExecutionStatus,
  coerceProjectSettings,
  type PipelineStage,
} from "@spikeclip/shared";
import type { PrismaService } from "../database/prisma.service";
import type { StorageService } from "../storage/storage.interface";
import type { FfmpegService } from "../external/ffmpeg.service";
import type { TranscriptionProvider } from "../external/transcription/transcription-provider.interface";
import type { SceneGenerationService } from "../../application/services/scene-generation.service";
import { isValidProjectExportJobData } from "./project-export.worker";
import { parseWorkerConcurrency } from "./worker-classes";
import type { StageEnqueuer } from "../../application/services/pipeline-orchestrator";
import {
  PermanentStageError,
  executeAcquisition,
  executeBoundaryOptimization,
  executeContentUnderstanding,
  executePreparation,
  executeSceneGeneration,
  type PipelineStageDeps,
  type StageArtifact,
  type StageContext,
} from "../../application/services/pipeline-stages";
import {
  advanceRun,
  failRunStage,
  recoverInflightRuns,
  sanitizeErrorMessage,
} from "../../application/services/pipeline-orchestrator";

/**
 * S-B — pipeline stage worker (docs/specs/SB-PIPELINE-ORCHESTRATOR.md B1).
 *
 * Thin BullMQ wrapper: load the run, dispatch the stage, then hand the result
 * to the shared orchestrator (advance / fail). Retry classification:
 * - `UnrecoverableError` (rights, missing source, corrupt media) — terminal
 *   immediately, no further attempts;
 * - `PermanentStageError` — converted to `UnrecoverableError` here;
 * - anything else — retried by BullMQ up to `attempts` with exponential
 *   backoff + jitter (set on the enqueue). The FINAL attempt failing is what
 *   terminal-fails the run, decided here where `job.attemptsMade` is visible.
 */

const CONNECTION = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379", 10),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

/** Attempts include the first try — mirrors `MAX_STAGE_ATTEMPTS`. */
export const STAGE_JOB_ATTEMPTS = 3;

export interface PipelineWorkerDeps {
  readonly prisma: PrismaService;
  readonly storage?: StorageService;
  readonly ffmpeg: FfmpegService;
  readonly transcription: TranscriptionProvider;
  readonly sceneGeneration: SceneGenerationService;
}

/** Stage execution + the queue used to chain the next stage (advance). */
export type PipelineJobDeps = PipelineStageDeps & { readonly queue: StageEnqueuer };

export interface StageJobData {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly stage: PipelineStage;
}

/** Strict v1 contract: reject unknown fields, malformed IDs and obsolete stages before DB access. */
export function isStageJobData(value: unknown): value is StageJobData {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  const keys = Object.keys(candidate).sort();
  return (
    keys.length === 3 &&
    keys[0] === "runId" &&
    keys[1] === "schemaVersion" &&
    keys[2] === "stage" &&
    candidate.schemaVersion === 1 &&
    typeof candidate.runId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate.runId) &&
    typeof candidate.stage === "string" &&
    (AUTO_STAGES as readonly string[]).includes(candidate.stage)
  );
}

/**
 * Execute one stage for one run — shared by the BullMQ worker and unit tests.
 *
 * Returns `false` when there was nothing to do (deleted run, terminal run,
 * stage already completed/cancelled) so callers can distinguish a no-op from
 * a completed stage. Throws on stage failure after recording the attempt
 * error; permanent failures are thrown as `UnrecoverableError`.
 */
export async function processStageJob(
  deps: PipelineJobDeps,
  data: StageJobData,
  isFinalAttempt = false,
): Promise<boolean> {
  const { prisma } = deps;
  const { runId, stage } = data;

  const run = await prisma.pipelineRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      status: true,
      projectId: true,
      sourceId: true,
      project: { select: { userId: true } },
      settingsJson: true,
      stageExecutions: { select: { stage: true, status: true, leaseExpiresAt: true } },
    },
  });
  if (run === null) return false; // run deleted — nothing to do
  if (
    run.status !== PipelineRunStatus.PENDING &&
    run.status !== PipelineRunStatus.RUNNING
  ) {
    return false; // terminal (cancelled / failed / completed)
  }

  const execution = run.stageExecutions.find((s) => s.stage === stage);
  if (execution === undefined) return false; // unknown stage for this run
  if (
    execution.status === StageExecutionStatus.COMPLETED ||
    execution.status === StageExecutionStatus.CANCELLED
  ) {
    // At-least-once delivery / recovery re-enqueue: the stage already
    // finished — do not re-apply side effects (AC-15).
    return false;
  }

  const settings = coerceProjectSettings(run.settingsJson);
  if (settings === null) {
    await failRunStage(deps, runId, stage, new Error("Stored project settings are invalid"));
    return false;
  }

  const ctx: StageContext = {
    runId,
    projectId: run.projectId,
    sourceId: run.sourceId,
    userId: run.project.userId,
    settings,
  };

  // Claim with a fencing token. Only one delivery can move a pending stage
  // into running; a live lease is never stolen by a duplicate or another replica.
  const claimToken = randomUUID();
  const claimedAt = new Date();
  const leaseExpiresAt = new Date(claimedAt.getTime() + 5 * 60 * 1000);
  const claim = await prisma.stageExecution.updateMany({
    where: {
      runId,
      stage,
      OR: [
        { status: StageExecutionStatus.PENDING },
        { status: StageExecutionStatus.RUNNING, leaseExpiresAt: { lt: claimedAt } },
        { status: StageExecutionStatus.RUNNING, leaseExpiresAt: null },
      ],
    },
    data: {
      status: StageExecutionStatus.RUNNING,
      attempt: { increment: 1 },
      startedAt: claimedAt,
      claimToken,
      leaseExpiresAt,
      heartbeatAt: claimedAt,
    },
  });
  if (claim.count !== 1) return false;

  await prisma.pipelineRun.updateMany({
    where: { id: runId, status: PipelineRunStatus.PENDING },
    data: { status: PipelineRunStatus.RUNNING, startedAt: claimedAt },
  });

  const heartbeat = setInterval(() => {
    const now = new Date();
    void prisma.stageExecution.updateMany({
      where: { runId, stage, status: StageExecutionStatus.RUNNING, claimToken },
      data: { heartbeatAt: now, leaseExpiresAt: new Date(now.getTime() + 5 * 60 * 1000) },
    }).catch(() => undefined);
  }, 30_000);

  const startedAt = Date.now();
  try {
    const artifact = await runStage(deps, ctx, stage);
    const durationMs = Date.now() - startedAt;
    const completed = await prisma.stageExecution.updateMany({
      where: { runId, stage, status: StageExecutionStatus.RUNNING, claimToken },
      data: {
        status: StageExecutionStatus.COMPLETED,
        artifactJson: artifact ?? {},
        durationMs,
        errorMessage: null,
        completedAt: new Date(),
        claimToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
      },
    });
    if (completed.count !== 1) return false;
    await advanceRun(deps, runId, stage);
    return true;
  } catch (error) {
    if (error instanceof PermanentStageError || error instanceof UnrecoverableError) {
      await failRunStage(deps, runId, stage, error, claimToken);
      if (error instanceof PermanentStageError) throw new UnrecoverableError(error.message);
      throw error;
    }
    if (isFinalAttempt) {
      // Terminal failure is fenced by the same claim token as completion.
      // A stale delivery cannot fail a stage that another worker reclaimed.
      await failRunStage(deps, runId, stage, error, claimToken);
    } else {
      const message = error instanceof Error ? error.message.slice(0, 200) : "Stage failed";
      await prisma.stageExecution.updateMany({
        where: { runId, stage, status: StageExecutionStatus.RUNNING, claimToken },
        data: {
          status: StageExecutionStatus.PENDING,
          errorMessage: message,
          claimToken: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
        },
      });
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}

async function runStage(
  deps: PipelineStageDeps,
  ctx: StageContext,
  stage: PipelineStage,
): Promise<StageArtifact | undefined> {
  switch (stage) {
    case "acquisition":
      return executeAcquisition(deps, ctx);
    case "preparation":
      return executePreparation(deps, ctx);
    case "content-understanding":
      return executeContentUnderstanding(deps, ctx);
    case "scene-generation":
      return executeSceneGeneration(deps, ctx);
    case "boundary-optimization":
      return executeBoundaryOptimization(deps, ctx);
    default:
      throw new PermanentStageError(`Stage ${stage} has no automatic handler`);
  }
}

export interface PipelineWorkerHandle {
  readonly worker: Worker;
  close(): Promise<void>;
}

/**
 * PRD §14 AC-15 — process-restart recovery: re-enqueue runs that were
 * pending or mid-stage when the previous process died, resuming from the
 * first non-terminal stage. Runs at worker startup; completed stages are
 * never re-executed (stage entry short-circuits on a completed row) and the
 * deterministic jobId means concurrent replicas enqueue at most one job per
 * (run, stage).
 */
export async function recoverPipelineRuns(prisma: PrismaService): Promise<number> {
  const producer = new Queue(QueueName.PIPELINE, { connection: CONNECTION });
  try {
    return await recoverInflightRuns({
      prisma,
      queue: {
        add: (name, data, opts) => producer.add(name, data, opts),
      },
    });
  } finally {
    await producer.close();
  }
}

type PipelineOutboxRow = {
  id: string;
  eventType: string;
  schemaVersion: number;
  payload: unknown;
  attempts: number;
  leaseToken: string | null;
};

const OUTBOX_BATCH_SIZE = 25;
const OUTBOX_MAX_ATTEMPTS = 12;

/** At-least-once delivery; deterministic BullMQ job IDs make republish safe. */
export function startPipelineOutboxRelay(
  prisma: PrismaService,
  producer: Queue,
  renderProducer?: Queue,
  packageProducer?: Queue,
  projectExportProducer?: Queue,
): { close: () => Promise<void> } {
  let inFlight: Promise<void> | null = null;
  let stopped = false;

  const reconcileMissingProjectExportOutbox = async (): Promise<void> => {
    const missing = await prisma.$queryRawUnsafe<Array<{ id: string; payload: unknown }>>(
      `SELECT clip."id",
        jsonb_strip_nulls(jsonb_build_object(
          'clipId', clip."id",
          'projectId', clip."projectId",
          'sourceId', clip."sourceId",
          'sceneId', clip."sceneId",
          'videoUrl', source."youtubeUrl",
          'startTime', scene."startTime",
          'endTime', scene."endTime",
          'platform', clip."platform"
        )) AS "payload"
       FROM "GeneratedClip" clip
       JOIN "ProjectScene" scene
         ON scene."id" = clip."sceneId" AND scene."projectId" = clip."projectId"
       JOIN "ProjectSource" source
         ON source."id" = clip."sourceId" AND source."projectId" = clip."projectId"
       WHERE clip."status" = 'queued'
         AND NOT EXISTS (
           SELECT 1 FROM "OutboxEvent" event
           WHERE event."eventType" = 'project.export.requested'
             AND event."aggregateId" = clip."id"
         )
       ORDER BY clip."createdAt" ASC
       LIMIT $1`,
      OUTBOX_BATCH_SIZE,
    );
    const valid = missing.filter((row) => isValidProjectExportJobData(row.payload));
    if (valid.length > 0) {
      await prisma.outboxEvent.createMany({
        data: valid.map((row) => ({
          eventType: "project.export.requested",
          aggregateId: row.id,
          schemaVersion: 1,
          dedupeKey: `project.export.requested:${row.id}`,
          payload: row.payload as never,
        })),
        skipDuplicates: true,
      });
    }
  };

  const reconcileMissingPackageOutbox = async (): Promise<void> => {
    const missing = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      'SELECT package."id" FROM "ExportPackage" package ' +
      'WHERE package."status" = \'queued\' AND NOT EXISTS (' +
      'SELECT 1 FROM "OutboxEvent" event WHERE event."eventType" = \'export.package.requested\' ' +
      'AND event."aggregateId" = package."id") ORDER BY package."createdAt" ASC LIMIT $1',
      OUTBOX_BATCH_SIZE,
    );
    if (missing.length > 0) {
      await prisma.outboxEvent.createMany({
        data: missing.map(({ id }) => ({
          eventType: "export.package.requested",
          aggregateId: id,
          schemaVersion: 1,
          dedupeKey: `export.package.requested:${id}`,
          payload: { exportId: id },
        })),
        skipDuplicates: true,
      });
    }
  };

  const reconcileMissingRenderOutbox = async (): Promise<void> => {
    // A process can die after the RenderJob transaction commits but before the
    // API records dispatch intent. Reconstruct missing intent from PostgreSQL.
    const missing = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      'SELECT render."id" FROM "RenderJob" render ' +
      'WHERE render."status" = \'queued\' AND NOT EXISTS (' +
      'SELECT 1 FROM "OutboxEvent" event WHERE event."eventType" = \'render.job.requested\' ' +
      'AND event."aggregateId" = render."id") ORDER BY render."createdAt" ASC LIMIT $1',
      OUTBOX_BATCH_SIZE,
    );
    if (missing.length > 0) {
      await prisma.outboxEvent.createMany({
        data: missing.map(({ id }) => ({
          eventType: "render.job.requested",
          aggregateId: id,
          schemaVersion: 1,
          dedupeKey: `render.job.requested:${id}`,
          payload: { jobId: id },
        })),
        skipDuplicates: true,
      });
    }
  };

  const reconcileDelivered = async (): Promise<void> => {
    // Join against active durable pipeline state so completed historical rows
    // cannot occupy the first page forever and starve live missing deliveries.
    const rows = await prisma.$queryRawUnsafe<Array<{
      id: string;
      payload: unknown;
      stageStatus: string;
      leaseExpiresAt: Date | null;
    }>>(
      'SELECT event."id", event."payload", stage."status" AS "stageStatus", stage."leaseExpiresAt" AS "leaseExpiresAt" ' +
      'FROM "OutboxEvent" event ' +
      'JOIN "PipelineRun" run ON run."id" = event."aggregateId" ' +
      'JOIN "StageExecution" stage ON stage."runId" = run."id" AND stage."stage" = event."payload"->>\'stage\' ' +
      'WHERE event."eventType" = \'pipeline.stage.requested\' AND event."status" = \'delivered\' ' +
      'AND run."status" IN (\'pending\', \'running\') ' +
      'AND stage."status" IN (\'pending\', \'running\') ' +
      'ORDER BY event."deliveredAt" DESC NULLS LAST LIMIT $1',
      OUTBOX_BATCH_SIZE,
    );
    for (const row of rows) {
      if (!isStageJobData(row.payload)) continue;
      const jobId = row.payload.runId + "-" + row.payload.stage;
      if (await producer.getJob(jobId)) continue;
      const now = new Date();
      if (row.stageStatus === StageExecutionStatus.RUNNING &&
          row.leaseExpiresAt !== null && row.leaseExpiresAt > now) continue;
      if (row.stageStatus === StageExecutionStatus.RUNNING) {
        const reclaimed = await prisma.stageExecution.updateMany({
          where: {
            runId: row.payload.runId,
            stage: row.payload.stage,
            status: StageExecutionStatus.RUNNING,
            OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
          },
          data: { status: StageExecutionStatus.PENDING, claimToken: null, leaseExpiresAt: null, heartbeatAt: null },
        });
        if (reclaimed.count !== 1) continue;
      }
      await prisma.outboxEvent.updateMany({
        where: { id: row.id, status: "delivered" },
        data: {
          status: "pending",
          availableAt: now,
          deliveredAt: null,
          lastError: "Redis delivery missing; reconciled from durable stage state",
        },
      });
    }

    if (renderProducer !== undefined) {
      const renderRows = await prisma.$queryRawUnsafe<Array<{ id: string; payload: unknown }>>(
        'SELECT event."id", event."payload" FROM "OutboxEvent" event ' +
        'JOIN "RenderJob" render ON render."id" = event."aggregateId" ' +
        'WHERE event."eventType" = \'render.job.requested\' AND event."status" = \'delivered\' ' +
        'AND render."status" = \'queued\' ORDER BY event."deliveredAt" DESC NULLS LAST LIMIT $1',
        OUTBOX_BATCH_SIZE,
      );
      for (const row of renderRows) {
        const payload = row.payload;
        if (typeof payload !== "object" || payload === null || Array.isArray(payload) ||
            typeof (payload as Record<string, unknown>).jobId !== "string") continue;
        const renderId = (payload as { jobId: string }).jobId;
        if (await renderProducer.getJob(`render-${renderId}`)) continue;
        await prisma.outboxEvent.updateMany({
          where: { id: row.id, status: "delivered" },
          data: {
            status: "pending",
            availableAt: new Date(),
            deliveredAt: null,
            lastError: "Redis render delivery missing; reconciled from durable render state",
          },
        });
      }
    }

    if (projectExportProducer !== undefined) {
      const projectRows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT event."id" FROM "OutboxEvent" event ' +
        'JOIN "GeneratedClip" clip ON clip."id" = event."aggregateId" ' +
        'WHERE event."eventType" = \'project.export.requested\' AND event."status" = \'delivered\' ' +
        'AND clip."status" = \'queued\' ORDER BY event."deliveredAt" DESC NULLS LAST LIMIT $1',
        OUTBOX_BATCH_SIZE,
      );
      for (const row of projectRows) {
        const event = await prisma.outboxEvent.findUnique({
          where: { id: row.id },
          select: { aggregateId: true },
        });
        if (!event) continue;
        if (await projectExportProducer.getJob(`proj-export-${event.aggregateId}`)) continue;
        await prisma.outboxEvent.updateMany({
          where: { id: row.id, status: "delivered" },
          data: {
            status: "pending",
            availableAt: new Date(),
            deliveredAt: null,
            lastError: "Redis project-export delivery missing; reconciled from durable clip state",
          },
        });
      }
    }

    if (packageProducer !== undefined) {
      const packageRows = await prisma.$queryRawUnsafe<Array<{ id: string; payload: unknown }>>(
        'SELECT event."id", event."payload" FROM "OutboxEvent" event ' +
        'JOIN "ExportPackage" package ON package."id" = event."aggregateId" ' +
        'WHERE event."eventType" = \'export.package.requested\' AND event."status" = \'delivered\' ' +
        'AND package."status" = \'queued\' ORDER BY event."deliveredAt" DESC NULLS LAST LIMIT $1',
        OUTBOX_BATCH_SIZE,
      );
      for (const row of packageRows) {
        const payload = row.payload;
        if (typeof payload !== "object" || payload === null || Array.isArray(payload) ||
            typeof (payload as Record<string, unknown>).exportId !== "string") continue;
        const exportId = (payload as { exportId: string }).exportId;
        if (await packageProducer.getJob(`exportpkg-${exportId}`)) continue;
        await prisma.outboxEvent.updateMany({
          where: { id: row.id, status: "delivered" },
          data: {
            status: "pending",
            availableAt: new Date(),
            deliveredAt: null,
            lastError: "Redis package delivery missing; reconciled from durable export state",
          },
        });
      }
    }
  };

  const drain = async (): Promise<void> => {
    await reconcileMissingRenderOutbox();
    await reconcileMissingPackageOutbox();
    await reconcileMissingProjectExportOutbox();
    await reconcileDelivered();
    const token = randomUUID();
    const rows = await prisma.$transaction(async (tx) =>
      tx.$queryRawUnsafe<PipelineOutboxRow[]>(
        'WITH candidates AS (' +
          ' SELECT "id" FROM "OutboxEvent"' +
          " WHERE ((\"status\" = 'pending' AND \"availableAt\" <= NOW())" +
          " OR (\"status\" = 'processing' AND \"leaseUntil\" <= NOW()))" +
          ' ORDER BY "createdAt" ASC FOR UPDATE SKIP LOCKED LIMIT $2' +
          ') UPDATE "OutboxEvent" AS event' +
          " SET \"status\" = 'processing', \"leaseToken\" = $1," +
          " \"leaseUntil\" = NOW() + INTERVAL '30 seconds'," +
          ' "attempts" = event."attempts" + 1, "updatedAt" = NOW()' +
          ' FROM candidates WHERE event."id" = candidates."id"' +
          ' RETURNING event."id", event."eventType", event."schemaVersion",' +
          ' event."payload", event."attempts", event."leaseToken"',
        token,
        OUTBOX_BATCH_SIZE,
      ),
    );

    for (const row of rows) {
      try {
        if (row.eventType === "pipeline.stage.requested" && row.schemaVersion === 1 && isStageJobData(row.payload)) {
          await producer.add("stage", row.payload, {
            jobId: row.payload.runId + "-" + row.payload.stage,
            attempts: STAGE_JOB_ATTEMPTS,
            backoff: { type: "custom" },
            removeOnComplete: { age: 3600, count: 100 },
            removeOnFail: { age: 86_400, count: 100 },
          });
        } else if (
          row.eventType === "render.job.requested" &&
          row.schemaVersion === 1 &&
          renderProducer !== undefined &&
          typeof row.payload === "object" &&
          row.payload !== null &&
          !Array.isArray(row.payload) &&
          typeof (row.payload as Record<string, unknown>).jobId === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test((row.payload as { jobId: string }).jobId) &&
          Object.keys(row.payload).length === 1
        ) {
          const renderId = (row.payload as { jobId: string }).jobId;
          const bullJobId = `render-${renderId}`;
          await renderProducer.add("render", { jobId: renderId }, {
            jobId: bullJobId,
            removeOnComplete: { age: 3600, count: 100 },
            removeOnFail: { age: 86400, count: 50 },
          });
          await prisma.renderJob.updateMany({
            where: { id: renderId, status: "queued" },
            data: { bullJobId },
          });
        } else if (
          row.eventType === "export.package.requested" &&
          row.schemaVersion === 1 &&
          packageProducer !== undefined &&
          typeof row.payload === "object" &&
          row.payload !== null &&
          !Array.isArray(row.payload) &&
          typeof (row.payload as Record<string, unknown>).exportId === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test((row.payload as { exportId: string }).exportId) &&
          Object.keys(row.payload).length === 1
        ) {
          const exportId = (row.payload as { exportId: string }).exportId;
          await packageProducer.add("build-package", { exportId }, {
            jobId: `exportpkg-${exportId}`,
            attempts: 3,
            backoff: { type: "exponential", delay: 5000 },
            removeOnComplete: { age: 3600, count: 100 },
            removeOnFail: { age: 86400, count: 100 },
          });
        } else if (
          row.eventType === "project.export.requested" &&
          row.schemaVersion === 1 &&
          projectExportProducer !== undefined &&
          isValidProjectExportJobData(row.payload)
        ) {
          const projectPayload = row.payload;
          await projectExportProducer.add("export-clip", projectPayload, {
            jobId: `proj-export-${projectPayload.clipId}`,
            attempts: 2,
            backoff: { type: "exponential", delay: 10_000 },
            removeOnComplete: { age: 3600, count: 100 },
            removeOnFail: { age: 86400, count: 100 },
          });
        } else {
          throw new UnrecoverableError("Unsupported or unavailable outbox event contract");
        }
        await prisma.outboxEvent.updateMany({
          where: { id: row.id, status: "processing", leaseToken: row.leaseToken },
          data: { status: "delivered", deliveredAt: new Date(), leaseToken: null, leaseUntil: null, lastError: null },
        });
      } catch (error) {
        const dead = row.attempts >= OUTBOX_MAX_ATTEMPTS || error instanceof UnrecoverableError;
        const delayMs = Math.min(3_600_000, 2_000 * 2 ** Math.min(row.attempts - 1, 10));
        await prisma.outboxEvent.updateMany({
          where: { id: row.id, status: "processing", leaseToken: row.leaseToken },
          data: {
            status: dead ? "dead" : "pending",
            availableAt: new Date(Date.now() + delayMs),
            leaseToken: null,
            leaseUntil: null,
            lastError: sanitizeErrorMessage(error),
          },
        });
      }
    }
  };

  const pump = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (inFlight) return inFlight;
    inFlight = drain()
      .catch((error: unknown) => {
        // A DB outage leaves the committed rows durable for the next poll.
        console.error("Pipeline outbox relay poll failed: " + sanitizeErrorMessage(error));
      })
      .finally(() => { inFlight = null; });
    return inFlight;
  };

  const timer = setInterval(() => { void pump(); }, 1_000);
  void pump();

  return {
    close: async () => {
      stopped = true;
      clearInterval(timer);
      if (inFlight) await inFlight;
    },
  };
}

/** Dedicated maintenance-role relay; independent of pipeline job consumption. */
export function createPipelineOutboxRelay(prisma: PrismaService): { close: () => Promise<void> } {
  const producer = new Queue(QueueName.PIPELINE, { connection: CONNECTION });
  const renderProducer = new Queue(QueueName.RENDER, { connection: CONNECTION });
  const packageProducer = new Queue(QueueName.EXPORT_PACKAGE, { connection: CONNECTION });
  const projectExportProducer = new Queue(QueueName.PROJECT_EXPORT, { connection: CONNECTION });
  const relay = startPipelineOutboxRelay(prisma, producer, renderProducer, packageProducer, projectExportProducer);
  return {
    close: async () => {
      await relay.close();
      await Promise.all([
        producer.close(),
        renderProducer.close(),
        packageProducer.close(),
        projectExportProducer.close(),
      ]);
    },
  };
}

export function createPipelineWorker(deps: PipelineWorkerDeps): PipelineWorkerHandle {
  // Producer handle for chaining the NEXT stage after one completes
  // (`advanceRun`). One queue connection shared by all jobs of this worker.
  const producer = new Queue(QueueName.PIPELINE, { connection: CONNECTION });
  const stageEnqueuer: StageEnqueuer = {
    add: (name, data, opts) => producer.add(name, data, opts),
  };

  const worker = new Worker<StageJobData>(
    QueueName.PIPELINE,
    async (job: Job<StageJobData>) => {
      if (!isStageJobData(job.data)) {
        throw new UnrecoverableError("Malformed pipeline stage job data");
      }
      const stageDeps: PipelineJobDeps = {
        prisma: deps.prisma,
        storage: deps.storage,
        ffmpeg: deps.ffmpeg,
        transcription: deps.transcription,
        sceneGeneration: deps.sceneGeneration,
        queue: stageEnqueuer,
      };
      const attempts = job.opts.attempts ?? STAGE_JOB_ATTEMPTS;
      await processStageJob(stageDeps, job.data, job.attemptsMade + 1 >= attempts);
    },
    {
      connection: CONNECTION,
      concurrency: parseWorkerConcurrency(process.env.PIPELINE_WORKER_CONCURRENCY, 2),
      // Full-jitter exponential backoff (PRD §12): uniform random in
      // [1 ms, min(30 s, 2 s · 2^(n−1))) — avoids retry herds across runs.
      settings: {
        backoffStrategy: (attemptsMade: number): number => {
          const baseMs = 2_000;
          const capMs = 30_000;
          const window = Math.min(capMs, baseMs * 2 ** Math.max(0, attemptsMade - 1));
          return Math.floor(Math.random() * window) + 1;
        },
      },
      // Job options (attempts, custom jittered backoff, retention) are set
      // per-job by the orchestrator's `enqueueStage` — every pipeline job is
      // enqueued through it, so no worker-level defaults are needed.
    },
  );
  return {
    worker,
    close: async () => {
      await worker.close();
      await producer.close();
    },
  };
}
