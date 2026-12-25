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
    if (existing) return existing.toRaw();

    const video = await this.youtubeProvider.getVideo(videoId);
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
      throw new BadRequestException("Invalid YouTube URL. Must be an HTTPS youtube.com or youtu.be link.");
    }

    const existing = await this.sourceRepo.findByProjectIdAndVideoId(projectId, videoId);
    if (existing) return existing.toRaw();

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const metadata = await this.ytdlpService.extractMetadata(canonicalUrl);
    const durationSeconds = parseSourceDuration(metadata.duration) ?? 0;
    this.assertSourceDurationWithinLimit(durationSeconds);

    const source = await this.sourceRepo.create({
      projectId,
      youtubeVideoId: videoId,
      youtubeUrl: canonicalUrl,
      title: metadata.title,
      thumbnailUrl: metadata.thumbnail,
      duration: durationSeconds,
      publishedAt: metadata.uploadDate,
      viewCount: metadata.viewCount ?? 0,
      metadataJson: { channelName: metadata.channelName },
    });
    return source.toRaw();
  }

  private extractVideoId(input: string): string | null {
    try {
      const parsed = new URL(input);
      const host = parsed.hostname.toLowerCase();
      const allowedHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"]);
      if (parsed.protocol !== "https:" || !allowedHosts.has(host) || parsed.username || parsed.password) {
        return null;
      }

      let candidate: string | null = null;
      if (host === "youtu.be" || host === "www.youtu.be") {
        candidate = parsed.pathname.split("/").filter(Boolean)[0] ?? null;
      } else if (parsed.pathname === "/watch") {
        candidate = parsed.searchParams.get("v");
      } else {
        candidate = parsed.pathname.match(/^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})\/?$/)?.[1] ?? null;
      }
      return candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
    } catch {
      return null;
    }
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
