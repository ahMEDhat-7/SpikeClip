/**
 * S-B — pipeline run API (docs/specs/SB-PIPELINE-ORCHESTRATOR.md).
 *
 *   POST   /projects/:projectId/pipeline-runs            start (or idempotently return) a run
 *   GET    /projects/:projectId/pipeline-runs            newest-first run history
 *   GET    /projects/:projectId/pipeline-runs/:runId     one run with stage detail
 *   POST   /projects/:projectId/pipeline-runs/:runId/cancel  cooperative cancel
 *
 * Session-authenticated (global guard); the service resolves project access
 * first — 404 for cross-tenant ids, 403 for members without `editProjects`
 * on mutating routes. Long processing never blocks the request: start
 * persists the run, enqueues stage 02 and returns immediately (ARCHITECTURE
 * §7 — API returns job/run IDs).
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import {
  PipelineRunService,
  StartPipelineRunBody,
  type PipelineRunView,
} from "./pipeline-run.service";

type AuthedRequest = Request & { user: { userId: string; email: string } };

@ApiTags("Pipeline Runs")
@ApiBearerAuth()
@Controller("projects")
export class PipelineRunController {
  constructor(private readonly runs: PipelineRunService) {}

  @Post(":projectId/pipeline-runs")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Start a pipeline run for a source (idempotent via idempotencyKey)",
  })
  async start(
    @Req() req: AuthedRequest,
    @Param("projectId") projectId: string,
    @Body() body: StartPipelineRunBody,
  ): Promise<PipelineRunView> {
    return this.runs.start(projectId, req.user.userId, body);
  }

  @Get(":projectId/pipeline-runs")
  @ApiOperation({ summary: "List pipeline runs for a project (newest first)" })
  async list(
    @Req() req: AuthedRequest,
    @Param("projectId") projectId: string,
  ): Promise<PipelineRunView[]> {
    return this.runs.list(projectId, req.user.userId);
  }

  @Get(":projectId/pipeline-runs/:runId")
  @ApiOperation({ summary: "One pipeline run with per-stage status and artifacts" })
  async get(
    @Req() req: AuthedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
  ): Promise<PipelineRunView> {
    return this.runs.getRun(projectId, runId, req.user.userId);
  }

  @Post(":projectId/pipeline-runs/:runId/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cooperatively cancel a pending/running pipeline run" })
  async cancel(
    @Req() req: AuthedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
  ): Promise<PipelineRunView> {
    return this.runs.cancel(projectId, runId, req.user.userId);
  }
}
