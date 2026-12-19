import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { IsObject, IsOptional, IsString, Length } from "class-validator";
import type { PipelineStage, ProjectSettings } from "@spikeclip/shared";
import { PipelineRunStatus, StageExecutionStatus } from "@spikeclip/shared";
// Value import (not `import type`): NestJS resolves constructor params via
// emitDecoratorMetadata, which needs the real class at runtime — a type-only
// import erases to `Object` and DI fails with "can't resolve dependencies".
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { QUEUE_SERVICE, type QueueService } from "../../domain/services/queue";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { BudgetService } from "../../application/services/budget.service";
import { AuditService } from "../../application/services/audit.service";
import {
  cancelRun as cancelRunRow,
  startRun,
  type StageEnqueuer,
} from "../../application/services/pipeline-orchestrator";

/**
 * S-B — pipeline run HTTP service (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 * Authorization boundary for the run API:
 * - start/cancel → `editProjects` (403 for read-only members, 404 cross-tenant);
 * - list/get → read access;
 * - the C3c budget gate (`assertWithinBudget`, fail-closed 402) runs before
 *   any run is persisted, because a run initiates spend (ASR, providers);
 * - rights confirmation is enforced inside `startRun` (FR-004).
 */

export class StartPipelineRunBody {
  @IsString()
  @Length(1, 64)
  sourceId!: string;

  /** Client-supplied idempotency key: same key → same run (PRD §12). */
  @IsOptional()
  @IsString()
  @Length(1, 128)
  idempotencyKey?: string;

  /**
   * Partial settings override for this run only (validated by
   * `coerceProjectSettings` — unknown enum values / out-of-range numbers
   * produce a 400, never a silent default).
   */
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
}

export interface PipelineStageView {
  stage: PipelineStage;
  order: number;
  status: StageExecutionStatus;
  attempts: number;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  durationMs: number | null;
  artifact: Record<string, unknown> | null;
}

export interface PipelineRunView {
  id: string;
  projectId: string;
  sourceId: string;
  mode: string;
  status: PipelineRunStatus;
  currentStage: PipelineStage | null;
  errorMessage: string | null;
  settings: ProjectSettings;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  stages: PipelineStageView[];
}

type RunWithStages = {
  id: string;
  projectId: string;
  sourceId: string;
  mode: string;
  status: string;
  currentStage: string | null;
  errorMessage: string | null;
  settingsJson: unknown;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  stageExecutions: Array<{
    stage: string;
    order: number;
    status: string;
    attempt: number;
    errorMessage: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    durationMs: number | null;
    artifactJson: unknown;
  }>;
};

const RUN_SELECT = {
  id: true,
  projectId: true,
  sourceId: true,
  mode: true,
  status: true,
  currentStage: true,
  errorMessage: true,
  settingsJson: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  stageExecutions: {
    orderBy: { order: "asc" as const },
    select: {
      stage: true,
      order: true,
      status: true,
      attempt: true,
      errorMessage: true,
      startedAt: true,
      completedAt: true,
      durationMs: true,
      artifactJson: true,
    },
  },
};

function toView(run: RunWithStages): PipelineRunView {
  return {
    id: run.id,
    projectId: run.projectId,
    sourceId: run.sourceId,
    mode: run.mode,
    status: run.status as PipelineRunStatus,
    currentStage: run.currentStage as PipelineStage | null,
    errorMessage: run.errorMessage,
    settings: run.settingsJson as ProjectSettings,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    stages: run.stageExecutions.map((s) => ({
      stage: s.stage as PipelineStage,
      order: s.order,
      status: s.status as StageExecutionStatus,
      attempts: s.attempt,
      errorMessage: s.errorMessage,
      startedAt: s.startedAt,
      completedAt: s.completedAt,
      durationMs: s.durationMs,
      artifact:
        s.artifactJson !== null && typeof s.artifactJson === "object"
          ? (s.artifactJson as Record<string, unknown>)
          : null,
    })),
  };
}

@Injectable()
export class PipelineRunService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    @Inject(QUEUE_SERVICE) private readonly queue: QueueService,
    private readonly budget: BudgetService,
    private readonly audit: AuditService,
  ) {}

  /** Adapter: orchestrator's `StageEnqueuer` over the domain queue port. */
  private stageEnqueuer(): StageEnqueuer {
    return {
      add: (_name, data, opts) => this.queue.addPipelineStage(data, opts),
    };
  }

  async start(
    projectId: string,
    userId: string,
    body: StartPipelineRunBody,
  ): Promise<PipelineRunView> {
    await this.access.requireCapability(projectId, userId, "editProjects");
    // C3c: fail-closed BEFORE persisting/enqueueing — a run initiates ASR
    // and provider spend, so an over-budget request must never reach Redis.
    await this.budget.assertWithinBudget();

    const result = await startRun(
      { prisma: this.prisma, queue: this.stageEnqueuer() },
      {
        projectId,
        sourceId: body.sourceId,
        userId,
        idempotencyKey: body.idempotencyKey,
        settings: body.settings,
      },
    );

    if (result.created) {
      await this.audit.record({
        actorUserId: userId,
        projectId,
        action: "pipeline.run_started",
        targetType: "pipeline_run",
        targetId: result.runId,
        metadata: { sourceId: body.sourceId, mode: result.settings.mode },
      });
    }
    return this.getRun(projectId, result.runId, userId);
  }

  async list(projectId: string, userId: string): Promise<PipelineRunView[]> {
    await this.access.requireView(projectId, userId);
    const runs = await this.prisma.pipelineRun.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: RUN_SELECT,
    });
    return (runs as unknown as RunWithStages[]).map(toView);
  }

  async getRun(
    projectId: string,
    runId: string,
    userId: string,
  ): Promise<PipelineRunView> {
    await this.access.requireView(projectId, userId);
    const run = await this.prisma.pipelineRun.findUnique({
      where: { id: runId },
      select: RUN_SELECT,
    });
    // Cross-tenant run ids are indistinguishable from missing ones (404).
    if (run === null || run.projectId !== projectId) {
      throw new NotFoundException("Pipeline run not found");
    }
    return toView(run as RunWithStages);
  }

  async cancel(
    projectId: string,
    runId: string,
    userId: string,
  ): Promise<PipelineRunView> {
    await this.access.requireCapability(projectId, userId, "editProjects");
    const existing = await this.prisma.pipelineRun.findUnique({
      where: { id: runId },
      select: { id: true, projectId: true },
    });
    if (existing === null || existing.projectId !== projectId) {
      throw new NotFoundException("Pipeline run not found");
    }

    await cancelRunRow({ prisma: this.prisma, queue: this.stageEnqueuer() }, runId);
    await this.audit.record({
      actorUserId: userId,
      projectId,
      action: "pipeline.run_cancelled",
      targetType: "pipeline_run",
      targetId: runId,
    });
    return this.getRun(projectId, runId, userId);
  }
}
