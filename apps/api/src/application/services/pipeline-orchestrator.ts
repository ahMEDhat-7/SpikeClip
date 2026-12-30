import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  AUTO_STAGES,
  DEFAULT_PROJECT_SETTINGS,
  PipelineRunStatus,
  StageExecutionStatus,
  coerceProjectSettings,
  type PipelineStage,
  type ProjectSettings,
} from "@spikeclip/shared";
import type { PrismaService } from "../../infrastructure/database/prisma.service";
import type { StageJobOptions } from "../../domain/services/queue";

/**
 * S-B — pipeline orchestration (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * A `PipelineRun` executes the auto-chained stages (`AUTO_STAGES`) for one
 * source against a FROZEN snapshot of the project settings. These functions
 * are plain (deps-injected) so the HTTP service and the BullMQ worker share
 * exactly one implementation and both are unit-testable without Nest.
 *
 * Invariants:
 * - idempotent create: an `(projectId, idempotencyKey)` pair yields one run;
 * - idempotent stage entry: `[runId, stage]` is unique and a completed stage
 *   short-circuits, so at-least-once queue delivery never double-applies (AC-15);
 * - cooperative cancel: terminal run states are guarded by `updateMany` status
 *   predicates, so a racing advance/cancel cannot resurrect a cancelled run;
 * - recovery: `recoverInflightRuns` persists dispatch intents for runs that were mid-flight when
 *   the process died, resuming from the first non-terminal stage.
 */

/** Bounded retry (PRD §12): attempts include the first try. */
export const MAX_STAGE_ATTEMPTS = 3;

/** Minimal queue surface the orchestrator needs (BullMQ `Queue` satisfies it). */
export interface StageEnqueuer {
  add(
    name: string,
    data: { schemaVersion: 1; runId: string; stage: PipelineStage },
    opts?: StageJobOptions,
  ): Promise<unknown>;
}

export interface OrchestratorDeps {
  readonly prisma: PrismaService;
  readonly queue: StageEnqueuer;
}

export interface StartRunInput {
  readonly projectId: string;
  readonly sourceId: string;
  readonly userId: string;
  readonly idempotencyKey?: string;
  /** Partial settings override layered over the project's stored settings. */
  readonly settings?: unknown;
}

export interface StartRunResult {
  readonly runId: string;
  readonly created: boolean;
  readonly settings: ProjectSettings;
}

const ACTIVE_RUN_STATUSES: string[] = [
  PipelineRunStatus.PENDING,
  PipelineRunStatus.RUNNING,
];

const NON_TERMINAL_STAGE_STATUSES: string[] = [
  StageExecutionStatus.PENDING,
  StageExecutionStatus.RUNNING,
];

const logger = new Logger("PipelineOrchestrator");

/**
 * Sanitize a failure for persistence (pattern shared with the BullMQ
 * workers): strip filesystem paths and credential-shaped fragments, cap the
 * length. Never persist a stack trace on a user-facing column.
 */
export function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/\/[^\s:]+/g, "[path]")
    .replace(/(?:password|secret|token|key)[=:]\S+/gi, "[redacted]")
    .slice(0, 200);
}


/**
 * Create (or idempotently return) a run for a source and persist its first
 * stage dispatch intent in the transactional outbox. Authorization, rights and the C3c budget gate belong to the caller
 * (HTTP service) — this function is also used by recovery/tests.
 */
export async function startRun(
  deps: OrchestratorDeps,
  input: StartRunInput,
): Promise<StartRunResult> {
  const { prisma } = deps;

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    select: { id: true, settingsJson: true },
  });
  if (project === null) throw new NotFoundException("Project not found");

  const source = await prisma.projectSource.findFirst({
    where: { id: input.sourceId, projectId: input.projectId },
    select: { id: true, rightsConfirmed: true, mediaStatus: true, storageKey: true },
  });
  if (source === null) throw new NotFoundException("Source not found");

  // FR-004: public availability is not permission — a run that acquires media
  // must carry an explicit, recorded rights assertion (403 = policy blocked).
  if (!source.rightsConfirmed) {
    throw new ForbiddenException(
      "Confirm your rights to this source before starting a pipeline run.",
    );
  }

  // A YouTube URL is metadata only. Reject before creating a run or queue job
  // unless the rights-confirmed original media has been uploaded to storage.
  if (
    source.mediaStatus !== "available" ||
    typeof source.storageKey !== "string" ||
    source.storageKey.length === 0 ||
    source.storageKey.startsWith("sources/scoped/")
  ) {
    throw new BadRequestException(
      "Upload the authorized original video before starting the clip pipeline.",
    );
  }

  // Settings precedence: defaults < stored project settings < run override.
  const merged: Record<string, unknown> = {
    ...DEFAULT_PROJECT_SETTINGS,
    ...(project.settingsJson !== null && typeof project.settingsJson === "object"
      ? (project.settingsJson as Record<string, unknown>)
      : {}),
    ...(input.settings !== undefined && input.settings !== null
      ? (input.settings as Record<string, unknown>)
      : {}),
  };
  const settings = coerceProjectSettings(merged);
  if (settings === null) {
    throw new BadRequestException(
      "Invalid pipeline settings: clipCount must be 1-20, minQuality 0-1, and every enum must be a known value.",
    );
  }

  if (input.idempotencyKey !== undefined && input.idempotencyKey.length > 0) {
    const existing = await prisma.pipelineRun.findUnique({
      where: {
        projectId_idempotencyKey: {
          projectId: input.projectId,
          idempotencyKey: input.idempotencyKey,
        },
      },
      select: { id: true },
    });
    if (existing !== null) {
      return { runId: existing.id, created: false, settings };
    }
  }

  const firstStage = AUTO_STAGES[0];
  const mode = settings.mode;

  let runId: string;
  try {
    runId = await prisma.$transaction(async (tx) => {
      const run = await tx.pipelineRun.create({
        data: {
          projectId: input.projectId,
          sourceId: input.sourceId,
          mode,
          settingsJson: settings,
          status: PipelineRunStatus.PENDING,
          currentStage: firstStage,
          idempotencyKey: input.idempotencyKey ?? null,
        },
        select: { id: true },
      });
      await tx.stageExecution.createMany({
        data: AUTO_STAGES.map((stage, index) => ({
          runId: run.id,
          stage,
          order: index,
          status: StageExecutionStatus.PENDING,
        })),
      });
      await tx.outboxEvent.create({
        data: {
          eventType: "pipeline.stage.requested",
          aggregateId: run.id,
          schemaVersion: 1,
          dedupeKey: "pipeline:" + run.id + ":" + firstStage + ":initial",
          payload: { schemaVersion: 1, runId: run.id, stage: firstStage },
        },
      });
      return run.id;
    });
  } catch (error) {
    // Two concurrent creates with the same key: the loser re-reads the winner.
    if (isUniqueViolation(error) && input.idempotencyKey !== undefined) {
      const winner = await prisma.pipelineRun.findUnique({
        where: {
          projectId_idempotencyKey: {
            projectId: input.projectId,
            idempotencyKey: input.idempotencyKey,
          },
        },
        select: { id: true },
      });
      if (winner !== null) return { runId: winner.id, created: false, settings };
    }
    throw error;
  }


  logger.log(
    `Pipeline run ${runId} started for source ${input.sourceId} (mode=${mode}, key=${input.idempotencyKey ?? "none"})`,
  );
  return { runId, created: true, settings };
}

/**
 * Mark `completedStage` done and enqueue the next auto-stage — or finalize the
 * run when the chain is exhausted. Safe to call more than once for the same
 * stage (idempotent): status guards make the second call a no-op.
 */
export async function advanceRun(
  deps: OrchestratorDeps,
  runId: string,
  completedStage: PipelineStage,
): Promise<void> {
  const { prisma } = deps;
  const index = AUTO_STAGES.indexOf(completedStage);
  if (index === -1) return; // a stage outside the auto chain never advances

  const next = AUTO_STAGES[index + 1];
  if (next === undefined) {
    const finalized = await prisma.pipelineRun.updateMany({
      where: { id: runId, currentStage: completedStage, status: { in: ACTIVE_RUN_STATUSES } },
      data: { status: PipelineRunStatus.COMPLETED, completedAt: new Date() },
    });
    if (finalized.count > 0) {
      logger.log(`Pipeline run ${runId} completed (last stage ${completedStage})`);
    }
    return;
  }

  // Compare-and-set the stage pointer and persist its dispatch intent in the
  // same transaction. A crash after commit cannot strand the next stage.
  await prisma.$transaction(async (tx) => {
    const advanced = await tx.pipelineRun.updateMany({
      where: { id: runId, currentStage: completedStage, status: { in: ACTIVE_RUN_STATUSES } },
      data: { status: PipelineRunStatus.RUNNING, currentStage: next },
    });
    if (advanced.count === 0) return;
    await tx.outboxEvent.create({
      data: {
        eventType: "pipeline.stage.requested",
        aggregateId: runId,
        schemaVersion: 1,
        dedupeKey: "pipeline:" + runId + ":" + next + ":v1",
        payload: { schemaVersion: 1, runId, stage: next },
      },
    });
  });
}

/** Terminal-fail a stage (retry budget exhausted) and its run. */
export async function failRunStage(
  deps: OrchestratorDeps,
  runId: string,
  stage: PipelineStage,
  error: unknown,
  claimToken?: string,
): Promise<void> {
  const message = sanitizeErrorMessage(error);
  const { prisma } = deps;

  const stageFailed = await prisma.stageExecution.updateMany({
    where: {
      runId,
      stage,
      status: { in: NON_TERMINAL_STAGE_STATUSES },
      ...(claimToken ? { claimToken } : {}),
    },
    data: {
      status: StageExecutionStatus.FAILED,
      errorMessage: message,
      completedAt: new Date(),
      claimToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
    },
  });
  if (stageFailed.count === 0) return;
  const failed = await prisma.pipelineRun.updateMany({
    where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } },
    data: {
      status: PipelineRunStatus.FAILED,
      errorMessage: message,
      completedAt: new Date(),
    },
  });
  if (failed.count > 0) {
    logger.warn(`Pipeline run ${runId} failed at stage ${stage}: ${message}`);
  }
}

/**
 * Cooperative cancel: flip the run and every non-terminal stage to cancelled.
 * A stage already executing finishes its current work, then its `advanceRun`
 * sees the terminal state and stops the chain.
 */
export async function cancelRun(
  deps: OrchestratorDeps,
  runId: string,
): Promise<{ status: string; alreadyTerminal: boolean }> {
  const { prisma } = deps;
  const run = await prisma.pipelineRun.findUnique({
    where: { id: runId },
    select: { id: true, status: true },
  });
  if (run === null) throw new NotFoundException("Pipeline run not found");
  if (!ACTIVE_RUN_STATUSES.includes(run.status)) {
    return { status: run.status, alreadyTerminal: true };
  }

  await prisma.$transaction([
    prisma.pipelineRun.updateMany({
      where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } },
      data: { status: PipelineRunStatus.CANCELLED, completedAt: new Date() },
    }),
    prisma.stageExecution.updateMany({
      where: { runId, status: { in: NON_TERMINAL_STAGE_STATUSES } },
      data: { status: StageExecutionStatus.CANCELLED, completedAt: new Date() },
    }),
    prisma.outboxEvent.updateMany({
      where: { aggregateId: runId, eventType: "pipeline.stage.requested", status: "pending" },
      data: { status: "cancelled", lastError: "Pipeline run cancelled" },
    }),
  ]);
  logger.log(`Pipeline run ${runId} cancelled`);
  return { status: PipelineRunStatus.CANCELLED, alreadyTerminal: false };
}

/**
 * Process-restart recovery (PRD §14 AC-15): re-enqueue runs that were pending
 * or mid-stage when the process died. Completed stages are never re-executed —
 * stage entry short-circuits on a completed `[runId, stage]` row. Idempotent:
 * calling it twice enqueues at most one job per stage (deterministic jobId).
 */
export async function recoverInflightRuns(deps: OrchestratorDeps): Promise<number> {
  const { prisma } = deps;
  const pageSize = 100;
  let cursor: string | undefined;
  let recovered = 0;

  // Page through the entire active set. A fixed first-page limit silently
  // strands runs after the first 100 whenever a backlog grows beyond that.
  // The unique id cursor keeps pagination stable while individual run rows
  // are reconciled and may leave the active set.
  for (;;) {
    const runs = await prisma.pipelineRun.findMany({
      where: { status: { in: ACTIVE_RUN_STATUSES } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: pageSize,
      select: {
        id: true,
        stageExecutions: {
          orderBy: { order: "asc" },
          select: { stage: true, status: true, leaseExpiresAt: true },
        },
      },
    });

    if (runs.length === 0) break;
    cursor = runs[runs.length - 1].id;

    for (const run of runs) {
      const unfinished = run.stageExecutions.find((s) =>
        NON_TERMINAL_STAGE_STATUSES.includes(s.status),
      );
      if (unfinished === undefined) {
        await prisma.pipelineRun.updateMany({
          where: { id: run.id, status: { in: ACTIVE_RUN_STATUSES } },
          data: { status: PipelineRunStatus.COMPLETED, completedAt: new Date() },
        });
        continue;
      }
      if (unfinished.status === StageExecutionStatus.RUNNING) {
        const now = new Date();
        if (unfinished.leaseExpiresAt !== null && unfinished.leaseExpiresAt > now) continue;
        const reclaimed = await prisma.stageExecution.updateMany({
          where: {
            runId: run.id,
            stage: unfinished.stage,
            status: StageExecutionStatus.RUNNING,
            OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
          },
          data: {
            status: StageExecutionStatus.PENDING,
            claimToken: null,
            leaseExpiresAt: null,
            heartbeatAt: null,
          },
        });
        if (reclaimed.count !== 1) continue;
      }
      // Recovery emits a fresh durable dispatch intent. Duplicate events are
      // harmless because the relay uses the stable (run, stage) BullMQ jobId.
      await prisma.outboxEvent.create({
        data: {
          eventType: "pipeline.stage.requested",
          aggregateId: run.id,
          schemaVersion: 1,
          dedupeKey: "pipeline:" + run.id + ":" + unfinished.stage + ":recovery:" + randomUUID(),
          payload: { schemaVersion: 1, runId: run.id, stage: unfinished.stage },
        },
      });
      recovered++;
    }

    if (runs.length < pageSize) break;
  }

  if (recovered > 0) {
    logger.log(`Recovered ${recovered} in-flight pipeline run(s) after restart`);
  }
  return recovered;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}
