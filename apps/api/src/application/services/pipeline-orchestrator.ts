import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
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
 * - recovery: `recoverInflightRuns` re-enqueues runs that were mid-flight when
 *   the process died, resuming from the first non-terminal stage.
 */

const JOB_NAME = "stage";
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

function enqueueStage(
  deps: OrchestratorDeps,
  runId: string,
  stage: PipelineStage,
): Promise<unknown> {
  // Deterministic jobId: a redelivered start/advance can never stack a second
  // job for the same (run, stage) while one is still on the queue. Separator
  // is `-`, not `:` — BullMQ 5 rejects custom ids containing `:` (reserved
  // for repeatable-job keys). Run ids are fixed-length UUIDs, so
  // `${runId}-${stage}` is collision-free across runs and stages.
  return deps.queue.add(
    JOB_NAME,
    { schemaVersion: 1, runId, stage },
    {
      jobId: `${runId}-${stage}`,
      attempts: MAX_STAGE_ATTEMPTS,
      // Exponential backoff WITH jitter (PRD §12): the worker resolves the
      // actual delay via its `backoffStrategy` (full jitter, 2 s base,
      // 30 s cap).
      backoff: { type: "custom" },
      removeOnComplete: { age: 3600, count: 100 },
      removeOnFail: { age: 86_400, count: 100 },
    },
  );
}

/**
 * Create (or idempotently return) a run for a source and enqueue its first
 * stage. Authorization, rights and the C3c budget gate belong to the caller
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

  try {
    await enqueueStage(deps, runId, firstStage);
  } catch (error) {
    // The database row already exists. Leaving it pending would make the UI
    // show an endless spinner until a worker restart/recovery pass.
    await failRunStage(deps, runId, firstStage, error);
    throw new ServiceUnavailableException(
      "The processing queue is temporarily unavailable. This run was marked as failed; please retry.",
    );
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
      where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } },
      data: { status: PipelineRunStatus.COMPLETED, completedAt: new Date() },
    });
    if (finalized.count > 0) {
      logger.log(`Pipeline run ${runId} completed (last stage ${completedStage})`);
    }
    return;
  }

  const advanced = await prisma.pipelineRun.updateMany({
    where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } },
    data: { status: PipelineRunStatus.RUNNING, currentStage: next },
  });
  if (advanced.count === 0) return; // run was cancelled/failed concurrently
  try {
    await enqueueStage(deps, runId, next);
  } catch (error) {
    // The previous stage is already complete, so its BullMQ retry cannot
    // safely enqueue this stage again. Fail the pending stage explicitly
    // rather than leaving the run stranded in "running".
    await failRunStage(deps, runId, next, error);
    throw new ServiceUnavailableException(
      "The next processing stage could not be queued. This run was marked as failed; please retry.",
    );
  }
}

/** Terminal-fail a stage (retry budget exhausted) and its run. */
export async function failRunStage(
  deps: OrchestratorDeps,
  runId: string,
  stage: PipelineStage,
  error: unknown,
): Promise<void> {
  const message = sanitizeErrorMessage(error);
  const { prisma } = deps;

  await prisma.stageExecution.updateMany({
    where: { runId, stage, status: { in: NON_TERMINAL_STAGE_STATUSES } },
    data: {
      status: StageExecutionStatus.FAILED,
      errorMessage: message,
      completedAt: new Date(),
    },
  });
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
          select: { stage: true, status: true },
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
        await prisma.stageExecution.updateMany({
          where: { runId: run.id, stage: unfinished.stage, status: StageExecutionStatus.RUNNING },
          data: { status: StageExecutionStatus.PENDING },
        });
      }
      await enqueueStage(deps, run.id, unfinished.stage as PipelineStage);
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
