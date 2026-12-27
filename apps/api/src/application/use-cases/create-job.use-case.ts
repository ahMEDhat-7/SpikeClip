import { Injectable, Logger, Inject, BadRequestException, ServiceUnavailableException, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { Job } from "../../domain/entities/job.entity";
import { YoutubeUrl } from "../../domain/value-objects/youtube-url";
import { JobRepository, JOB_REPOSITORY } from "../../domain/repositories/job.repository";
import { YOUTUBE_STUDIO_PROVIDER, type YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";
import { QueueService, QUEUE_SERVICE } from "../../domain/services/queue";
import { JobResponseDto } from "../dto/job-response.dto";
import { parseSourceDuration, type HeatmapSpike } from "@spikeclip/shared";

@Injectable()
export class CreateJobUseCase {
  private readonly logger = new Logger(CreateJobUseCase.name);

  constructor(
    @Inject(JOB_REPOSITORY) private readonly jobRepository: JobRepository,
    @Inject(YOUTUBE_STUDIO_PROVIDER) private readonly youtube: YoutubeStudioProvider,
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
  ) {}

  async execute(url: string, userId: string): Promise<JobResponseDto> {
    const youtubeUrl = YoutubeUrl.create(url);
    const videoId = youtubeUrl.videoId;
    const metadata = await this.youtube.getPublicVideo(videoId);
    const duration = parseSourceDuration(metadata.duration);
    if (duration === null || duration <= 0) {
      throw new BadRequestException("YouTube did not return a valid video duration for this source.");
    }

    // Retention reports are creator-authorized Analytics API data, not the
    // public Studio player heatmap. They are available only when the connected
    // Google account owns the requested video and has Analytics permission.
    const startDate = metadata.publishedAt.slice(0, 10);
    const endDate = new Date().toISOString().slice(0, 10);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(startDate)) {
      throw new BadRequestException("YouTube did not return a valid publication date for this video.");
    }
    let retention;
    try {
      retention = await this.youtube.getVideoRetention(userId, videoId, startDate, endDate);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (!(error instanceof ForbiddenException) && !(error instanceof UnauthorizedException)) throw error;
      throw new BadRequestException(
        "Creator retention data is available only for videos on your connected YouTube channel. Connect the owning channel or use the project workflow with an authorized original-media upload.",
      );
    }

    const ordered = retention
      .filter((point) => Number.isFinite(point.elapsedVideoTimeRatio)
        && Number.isFinite(point.audienceWatchRatio)
        && point.elapsedVideoTimeRatio >= 0
        && point.elapsedVideoTimeRatio <= 1)
      .sort((a, b) => a.elapsedVideoTimeRatio - b.elapsedVideoTimeRatio);
    const heatmap: HeatmapSpike[] = ordered.flatMap((point, index) => {
      const nextRatio = ordered[index + 1]?.elapsedVideoTimeRatio ?? 1;
      const startTime = Math.max(0, Math.floor(point.elapsedVideoTimeRatio * duration));
      const endTime = Math.min(duration, Math.ceil(nextRatio * duration));
      if (endTime <= startTime) return [];
      return [{ start_time: startTime, end_time: endTime, value: point.audienceWatchRatio }];
    });

    if (heatmap.length === 0) {
      throw new BadRequestException(
        "YouTube has no audience-retention report for this video yet. Confirm that it belongs to your connected channel and try again later.",
      );
    }

    const uploadDate = metadata.publishedAt ? metadata.publishedAt.slice(0, 10).replace(/-/g, "") : undefined;
    const job = new Job(
      crypto.randomUUID(),
      userId,
      youtubeUrl.toString(),
      metadata.title,
      metadata.thumbnailUrl,
      duration,
      Number(metadata.viewCount) || 0,
      uploadDate,
      metadata.channelTitle,
      "pending",
      undefined,
      heatmap,
    );

    const saved = await this.jobRepository.create(job);
    try {
      await this.queueService.addAnalysisJob(saved.id, { url: youtubeUrl.toString(), userId });
      this.logger.log(`Enqueued creator-retention analysis job for ${saved.id}`);
    } catch (error) {
      saved.markFailed("The processing queue is temporarily unavailable. Please retry.");
      await this.jobRepository.update(saved.id, {
        status: saved.status,
        errorMessage: saved.errorMessage,
        completedAt: saved.completedAt,
      }).catch((persistError) => {
        this.logger.error(`Could not persist queue failure for job ${saved.id}: ${persistError}`);
      });
      this.logger.error(`Failed to enqueue analysis job ${saved.id}: ${error}`);
      throw new ServiceUnavailableException("The processing queue is temporarily unavailable. Please retry in a moment.");
    }
    return JobResponseDto.fromEntity(saved);
  }
}
