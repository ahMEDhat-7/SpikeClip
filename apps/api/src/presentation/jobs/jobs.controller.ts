import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Body,
  Inject,
  Req,
  Sse,
  HttpCode,
  HttpStatus,
  NotFoundException,
  ForbiddenException,
  Logger,
  ParseUUIDPipe,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBearerAuth,
} from "@nestjs/swagger";
import { Request } from "express";
import { Observable } from "rxjs";
import { CreateJobUseCase } from "../../application/use-cases/create-job.use-case";
import { ExportClipsUseCase } from "../../application/use-cases/export-clips.use-case";
import { CreateJobDto } from "../../application/dto/create-job.dto";
import { ExportClipsDto } from "../../application/dto/export-clips.dto";
import { JobResponseDto } from "../../application/dto/job-response.dto";
import { JobRepository, JOB_REPOSITORY } from "../../domain/repositories/job.repository";
import { JobNotFoundException } from "../../domain/exceptions/job-not-found.exception";
import { ClipRepository, CLIP_REPOSITORY } from "../../domain/repositories/clip.repository";
import { Throttle } from "@nestjs/throttler";
import { AuthService } from "../../infrastructure/auth/auth.service";
import { toClipResponse } from "../../application/mappers/clip.mapper";
import { ClipResponseDto } from "../clips/dto/clip-response.dto";
import { RedisService } from "../../infrastructure/redis/redis.service";
import { QueueService, QUEUE_SERVICE } from "../../domain/services/queue";
import { subscribeToJobProgress } from "../../infrastructure/redis/progress-subscriber";
import { JobStatus, PlanTier, MAX_SCENES_PER_EXPORT, FREE_PLAN_MAX_SCENES } from "@spikeclip/shared";

@ApiTags("Jobs")
@Controller("jobs")
export class JobsController {
  private readonly logger = new Logger(JobsController.name);
  constructor(
    private readonly createJobUseCase: CreateJobUseCase,
    private readonly exportClipsUseCase: ExportClipsUseCase,
    @Inject(JOB_REPOSITORY) private readonly jobRepository: JobRepository,
    @Inject(CLIP_REPOSITORY) private readonly clipRepository: ClipRepository,
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
    private readonly authService: AuthService,
    private readonly redisService: RedisService
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: "Create a creator-retention analysis job", description: "Uses official YouTube Data API metadata and creator-authorized YouTube Analytics retention reports. Requires a connected Google account with Analytics read access and ownership of the requested video. Public third-party videos should use the project workflow with a rights-confirmed original-media upload." })
  @ApiResponse({ status: 201, description: "Job created successfully", type: JobResponseDto })
  @ApiResponse({ status: 400, description: "Invalid YouTube URL" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Analysis quota exceeded" })
  async create(@Body() dto: CreateJobDto, @Req() req: Request & { user: { userId: string } }): Promise<JobResponseDto> {
    const canAnalyze = await this.authService.checkCanAnalyze(req.user.userId);
    if (!canAnalyze) {
      throw new ForbiddenException("Analysis quota exceeded. Upgrade your plan for unlimited analyses.");
    }
    try {
      await this.redisService.ping();
    } catch {
      throw new ServiceUnavailableException("Service temporarily unavailable. Please try again in a moment.");
    }

    // Reserve quota atomically BEFORE creating/enqueueing work. The previous
    // order could enqueue two concurrent jobs, then soft-delete one when its
    // post-enqueue quota increment lost the race; the worker could still run
    // that deleted, unbilled job.
    const reserved = await this.authService.incrementAnalyses(req.user.userId);
    if (!reserved) {
      throw new ForbiddenException("Analysis quota exceeded. Upgrade your plan for unlimited analyses.");
    }

    try {
      return await this.createJobUseCase.execute(dto.url, req.user.userId);
    } catch (error) {
      await this.authService.decrementAnalyses(req.user.userId).catch((refundError) => {
        // Do not hide the original failure; billing reconciliation can alert
        // on the failed refund from the API logs.
        this.logger.error("Failed to release analysis quota reservation", refundError);
      });
      throw error;
    }
  }

  @Get(":id")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get job by ID", description: "Returns a single job with its current status, scenes, and heatmap data." })
  @ApiParam({ name: "id", description: "Job UUID", example: "550e8400-e29b-41d4-a716-446655440000" })
  @ApiResponse({ status: 200, description: "Job found", type: JobResponseDto })
  @ApiResponse({ status: 404, description: "Job not found" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden — job does not belong to you" })
  async findOne(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: Request & { user: { userId: string } }
  ): Promise<JobResponseDto> {
    const job = await this.jobRepository.findById(id);
    if (!job) throw new JobNotFoundException(id);
    if (job.userId !== req.user.userId) {
      throw new ForbiddenException("Job does not belong to you");
    }
    return JobResponseDto.fromEntity(job);
  }

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: "List jobs for current user", description: "Returns all jobs for the authenticated user, ordered by creation date descending." })
  @ApiResponse({ status: 200, description: "List of jobs", type: [JobResponseDto] })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async findAll(@Req() req: Request & { user: { userId: string } }): Promise<JobResponseDto[]> {
    const jobs = await this.jobRepository.findByUserId(req.user.userId);
    return jobs.map(JobResponseDto.fromEntity);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Delete a job", description: "Soft-deletes a job and its clips. The job will no longer appear in listings." })
  @ApiParam({ name: "id", description: "Job UUID" })
  @ApiResponse({ status: 200, description: "Job deleted" })
  @ApiResponse({ status: 404, description: "Job not found" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden — job does not belong to you" })
  async remove(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: Request & { user: { userId: string } }
  ): Promise<{ ok: true }> {
    const job = await this.jobRepository.findById(id);
    if (!job) throw new JobNotFoundException(id);
    if (job.userId !== req.user.userId) {
      throw new ForbiddenException("Job does not belong to you");
    }
    await this.jobRepository.softDelete(id);
    await this.jobRepository.softDeleteClips(id);
    return { ok: true };
  }

  @Get(":id/clips")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get clips for a job", description: "Returns all clips (scenes) for a given job." })
  @ApiParam({ name: "id", description: "Job UUID" })
  @ApiResponse({ status: 200, description: "List of clips", type: [ClipResponseDto] })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden — job does not belong to you" })
  async getClips(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: Request & { user: { userId: string } }
  ): Promise<import("../clips/dto/clip-response.dto").ClipResponseDto[]> {
    const job = await this.jobRepository.findById(id);
    if (!job) throw new NotFoundException(`Job ${id} not found`);
    if (job.userId !== req.user.userId) {
      throw new ForbiddenException("Job does not belong to you");
    }

    const clips = await this.jobRepository.findClipsByJobId(id);
    return clips.map(toClipResponse);
  }

  @Post(":id/process")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: "Retry creator-retention analysis", description: "Re-enqueues a failed creator-retention analysis job. Only persisted YouTube Analytics retention data is processed; no YouTube URL is downloaded." })
  @ApiParam({ name: "id", description: "Job UUID" })
  @ApiResponse({ status: 200, description: "Job re-enqueued for processing", type: JobResponseDto })
  @ApiResponse({ status: 404, description: "Job not found" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden — job does not belong to you" })
  async process(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: Request & { user: { userId: string } }
  ): Promise<JobResponseDto> {
    const job = await this.jobRepository.findById(id);
    if (!job) throw new NotFoundException(`Job ${id} not found`);
    if (job.userId !== req.user.userId) {
      throw new ForbiddenException("Job does not belong to you");
    }

    // Re-enqueue the analysis job instead of processing synchronously
    await this.queueService.addAnalysisJob(job.id, { url: job.url, userId: req.user.userId });
    await this.jobRepository.update(job.id, { status: "pending" });

    return JobResponseDto.fromEntity(job);
  }

  @Get(":id/progress")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Subscribe to job progress via SSE", description: "Returns a server-sent event stream with real-time progress updates from the worker." })
  @ApiParam({ name: "id", description: "Job UUID" })
  @ApiResponse({ status: 200, description: "SSE stream of progress events" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden — job does not belong to you" })
  progress(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: Request & { user: { userId: string } }
  ): Observable<{ data: any }> {
    return new Observable<{ data: any }>((observer) => {
      let unsubscribe: () => void = () => {};
      let cancelled = false;

      // Authorization MUST finish before opening the Redis subscription. The
      // old ordering subscribed immediately and could deliver another user's
      // progress events during the ownership-check race.
      void this.jobRepository.findById(id).then((job) => {
        if (!job || job.userId !== req.user.userId) {
          observer.error(new ForbiddenException("Job not found or unauthorized"));
          return;
        }

        if (job.status === JobStatus.COMPLETED || job.status === JobStatus.FAILED) {
          observer.next({
            data: {
              jobId: id,
              progress: job.status === JobStatus.COMPLETED ? 100 : 0,
              step: job.status,
            },
          });
          observer.complete();
          return;
        }

        if (cancelled) return;
        observer.next({ data: { jobId: id, progress: (job as any).progress ?? 0, step: "subscribed" } });
        const subscription = subscribeToJobProgress(
          id,
          (event) => {
            observer.next({ data: event });
            if (event.step === "completed" || event.step === "failed") observer.complete();
          },
          (err) => observer.error(err),
        );
        unsubscribe = subscription.unsubscribe;
        if (cancelled) unsubscribe();
      }).catch(() => observer.error(new NotFoundException("Job not found")));

      return () => {
        cancelled = true;
        unsubscribe();
      };
    });
  }

  @Post(":id/export")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: "Export clips from job", description: "Queues export jobs for selected scenes. Returns clip job IDs for tracking." })
  @ApiParam({ name: "id", description: "Job UUID" })
  @ApiResponse({
    status: 200,
    description: "Export jobs queued",
    schema: {
      type: "object",
      properties: {
        jobId: { type: "string", example: "550e8400-e29b-41d4-a716-446655440000" },
        clipJobIds: { type: "array", items: { type: "string" }, example: ["550e8400-...-0", "550e8400-...-2"] },
      },
    },
  })
  @ApiResponse({ status: 404, description: "Job not found" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden — job does not belong to you" })
  async export(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ExportClipsDto,
    @Req() req: Request & { user: { userId: string } }
  ): Promise<{ jobId: string; clipJobIds: string[] }> {
    const job = await this.jobRepository.findById(id);
    if (!job) throw new NotFoundException(`Job ${id} not found`);
    if (job.userId !== req.user.userId) {
      throw new ForbiddenException("Job does not belong to you");
    }
    if (job.status !== JobStatus.COMPLETED) {
      throw new ForbiddenException("Job has not completed processing yet");
    }

    let scenes = dto.scenes;

    const user = await this.authService.getProfile(req.user.userId);
    if (user?.plan === PlanTier.FREE && scenes.length > FREE_PLAN_MAX_SCENES) {
      scenes = scenes.slice(0, FREE_PLAN_MAX_SCENES);
    }

    if (scenes.length > MAX_SCENES_PER_EXPORT) {
      scenes = scenes.slice(0, MAX_SCENES_PER_EXPORT);
    }

    return this.exportClipsUseCase.execute(id, scenes, req.user.userId, {
      platform: dto.platform,
      format: dto.format,
      quality: dto.quality,
      captions: dto.captions,
      music: dto.music,
      templateId: dto.templateId,
      templateConfig: dto.templateConfig as Record<string, unknown> | undefined,
      actions: dto.actions,
    });
  }
}
