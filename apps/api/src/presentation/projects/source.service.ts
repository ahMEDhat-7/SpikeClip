import { Injectable, Inject, Logger, NotFoundException, BadRequestException } from "@nestjs/common";
import {
  MAX_SOURCE_DURATION_SECONDS,
  formatDurationHuman,
  parseSourceDuration,
} from "@spikeclip/shared";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { YOUTUBE_STUDIO_PROVIDER, type YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { AuditService } from "../../application/services/audit.service";
import { YtdlpService } from "../../infrastructure/external/ytdlp.service";

@Injectable()
export class SourceService {
  private readonly logger = new Logger(SourceService.name);

  constructor(
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(YOUTUBE_STUDIO_PROVIDER) private readonly youtubeProvider: YoutubeStudioProvider,
    private readonly access: ProjectAccessService,
    private readonly ytdlpService: YtdlpService,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string, projectId: string) {
    await this.access.requireView(projectId, userId);
    const sources = await this.sourceRepo.findByProjectId(projectId);
    return sources.map((s) => s.toRaw());
  }

  async add(userId: string, projectId: string, videoId: string) {
    await this.access.requireEdit(projectId, userId);
    const existing = await this.sourceRepo.findByProjectIdAndVideoId(projectId, videoId);
    if (existing) {
      return existing.toRaw();
    }

    const video = await this.youtubeProvider.getVideo(videoId);
    // YouTube reports ISO 8601 ("PT1H2M"); parse both provider shapes so the
    // C3 duration cap (PRD §16, 3 hours) sees a real number on this path too.
    const durationSeconds = parseSourceDuration(video.duration) ?? 0;
    this.assertSourceDurationWithinLimit(durationSeconds);
    const source = await this.sourceRepo.create({
      projectId,
      youtubeVideoId: videoId,
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title: video.title,
      description: video.description,
      thumbnailUrl: video.thumbnailUrl,
      duration: durationSeconds,
      publishedAt: video.publishedAt,
      viewCount: parseInt(video.viewCount) || 0,
      likeCount: parseInt(video.likeCount) || 0,
      commentCount: parseInt(video.commentCount) || 0,
      privacyStatus: video.privacyStatus,
      metadataJson: { tags: video.tags, categoryId: video.categoryId, defaultLanguage: video.defaultLanguage },
    });
    return source.toRaw();
  }

  async addByUrl(userId: string, projectId: string, url: string) {
    await this.access.requireEdit(projectId, userId);

    const videoId = this.extractVideoId(url);
    if (!videoId) {
      throw new BadRequestException("Invalid YouTube URL. Must be a youtube.com or youtu.be link.");
    }

    const existing = await this.sourceRepo.findByProjectIdAndVideoId(projectId, videoId);
    if (existing) {
      return existing.toRaw();
    }

    const metadata = await this.ytdlpService.extractMetadata(url);

    // yt-dlp reports seconds; validate before persisting (C3, PRD §16).
    const durationSeconds = parseSourceDuration(metadata.duration) ?? 0;
    this.assertSourceDurationWithinLimit(durationSeconds);

    const source = await this.sourceRepo.create({
      projectId,
      youtubeVideoId: videoId,
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title: metadata.title,
      thumbnailUrl: metadata.thumbnail,
      duration: durationSeconds,
      publishedAt: metadata.uploadDate,
      viewCount: metadata.viewCount ?? 0,
      metadataJson: { channelName: metadata.channelName },
    });
    return source.toRaw();
  }

  private extractVideoId(url: string): string | null {
    const patterns = [
      /(?:youtube\.com\/watch\?[^#]*v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    ];
    for (const p of patterns) {
      const m = url.match(p);
      if (m) return m[1];
    }
    return null;
  }

  /**
   * C3 — source duration cap (PRD §16 decision record: 3 hours maximum).
   * Runs at validation, before the source row exists, so an over-long video
   * never reaches acquisition or the pipeline. The message states the actual
   * and allowed durations so the user can act on it.
   */
  private assertSourceDurationWithinLimit(durationSeconds: number): void {
    if (durationSeconds > MAX_SOURCE_DURATION_SECONDS) {
      throw new BadRequestException(
        `This source is ${formatDurationHuman(durationSeconds)} long; the maximum supported source duration is ` +
          `${formatDurationHuman(MAX_SOURCE_DURATION_SECONDS)}. Please choose a shorter source.`,
      );
    }
  }

  async remove(userId: string, projectId: string, sourceId: string) {
    await this.access.requireEdit(projectId, userId);
    return this.sourceRepo.delete(sourceId);
  }

  async updateMediaStatus(userId: string, projectId: string, sourceId: string, status: string, storageKey?: string, errorMessage?: string) {
    await this.access.requireEdit(projectId, userId);
    return this.sourceRepo.update(sourceId, { mediaStatus: status, storageKey, errorMessage });
  }

  async confirmRights(userId: string, projectId: string, sourceId: string) {
    await this.access.requireEdit(projectId, userId);
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) {
      throw new NotFoundException("Source not found");
    }
    // Audited BEFORE the write: if the write fails the event would claim
    // confirmation that never persisted — a false positive here is worse than
    // a missing row (the error log still carries the attempt).
    await this.audit.record({
      actorUserId: userId,
      projectId,
      action: "source.rights_confirmed",
      targetType: "source",
      targetId: sourceId,
      metadata: { videoId: source.youtubeVideoId },
    });
    return this.sourceRepo.update(sourceId, {
      rightsConfirmed: true,
      rightsConfirmedAt: new Date(),
      rightsConfirmedBy: userId,
    });
  }
}

