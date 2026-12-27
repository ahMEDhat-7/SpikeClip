import { Injectable, Inject, NotFoundException, BadRequestException } from "@nestjs/common";
import {
  MAX_SOURCE_DURATION_SECONDS,
  formatDurationHuman,
  parseSourceDuration,
} from "@spikeclip/shared";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { AuditService } from "../../application/services/audit.service";
import { YOUTUBE_STUDIO_PROVIDER, type YoutubeStudioProvider } from "../../domain/ports/youtube-studio.provider";
import { YoutubeUrl } from "../../domain/value-objects/youtube-url";

@Injectable()
export class SourceService {
  constructor(
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    private readonly access: ProjectAccessService,
    @Inject(YOUTUBE_STUDIO_PROVIDER) private readonly youtube: YoutubeStudioProvider,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string, projectId: string) {
    await this.access.requireView(projectId, userId);
    const sources = await this.sourceRepo.findByProjectId(projectId);
    return sources.map((s) => s.toRaw());
  }

  async add(userId: string, projectId: string, videoId: string) {
    await this.access.requireEdit(projectId, userId);
    try {
      videoId = YoutubeUrl.create(`https://www.youtube.com/watch?v=${videoId}`).videoId;
    } catch {
      throw new BadRequestException("Invalid YouTube video ID.");
    }
    const existing = await this.sourceRepo.findByProjectIdAndVideoId(projectId, videoId);
    if (existing) return existing.toRaw();

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const metadata = await this.youtube.getPublicVideo(videoId);
    const durationSeconds = parseSourceDuration(metadata.duration);
    if (durationSeconds === null || durationSeconds <= 0) throw new BadRequestException("YouTube did not provide a valid video duration.");
    this.assertSourceDurationWithinLimit(durationSeconds);
    const source = await this.sourceRepo.create({
      projectId,
      youtubeVideoId: videoId,
      youtubeUrl: canonicalUrl,
      title: metadata.title,
      thumbnailUrl: metadata.thumbnailUrl,
      duration: durationSeconds,
      publishedAt: metadata.publishedAt,
      viewCount: Number(metadata.viewCount) || 0,
      metadataJson: { channelName: metadata.channelTitle },
    });
    return source.toRaw();
  }

  async addByUrl(userId: string, projectId: string, url: string) {
    await this.access.requireEdit(projectId, userId);
    let videoId: string;
    try {
      videoId = YoutubeUrl.create(url).videoId;
    } catch {
      throw new BadRequestException("Invalid YouTube URL. Must be a supported HTTPS YouTube link with a valid video ID.");
    }

    const existing = await this.sourceRepo.findByProjectIdAndVideoId(projectId, videoId);
    if (existing) return existing.toRaw();

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const metadata = await this.youtube.getPublicVideo(videoId);
    const durationSeconds = parseSourceDuration(metadata.duration);
    if (durationSeconds === null || durationSeconds <= 0) throw new BadRequestException("YouTube did not provide a valid video duration.");
    this.assertSourceDurationWithinLimit(durationSeconds);

    const source = await this.sourceRepo.create({
      projectId,
      youtubeVideoId: videoId,
      youtubeUrl: canonicalUrl,
      title: metadata.title,
      thumbnailUrl: metadata.thumbnailUrl,
      duration: durationSeconds,
      publishedAt: metadata.publishedAt,
      viewCount: Number(metadata.viewCount) || 0,
      metadataJson: { channelName: metadata.channelTitle },
    });
    return source.toRaw();
  }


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
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) throw new NotFoundException("Source not found");
    return this.sourceRepo.delete(sourceId);
  }

  async updateMediaStatus(userId: string, projectId: string, sourceId: string, status: string, storageKey?: string, errorMessage?: string) {
    await this.access.requireEdit(projectId, userId);
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) throw new NotFoundException("Source not found");
    return this.sourceRepo.update(sourceId, { mediaStatus: status, storageKey, errorMessage });
  }

  async confirmRights(userId: string, projectId: string, sourceId: string) {
    await this.access.requireEdit(projectId, userId);
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) throw new NotFoundException("Source not found");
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
