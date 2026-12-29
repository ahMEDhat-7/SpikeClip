import { Injectable, Inject, NotFoundException, BadRequestException, UnauthorizedException, ForbiddenException, Logger } from "@nestjs/common";
import { unlink, lstat, realpath, open, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve, relative, sep, isAbsolute } from "node:path";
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
import { STORAGE_SERVICE, type StorageService } from "../../infrastructure/storage/storage.interface";

@Injectable()
export class SourceService {
  private static readonly UPLOAD_TEMP_ROOT = "/tmp/spikeclip-source-uploads";

  private async resolveSafeUploadTempPath(candidatePath: string): Promise<string | null> {
    try {
      const resolvedRoot = resolve(SourceService.UPLOAD_TEMP_ROOT);

      if (!isAbsolute(candidatePath)) return null;

      const resolvedCandidate = resolve(candidatePath);
      const relToResolvedRoot = relative(resolvedRoot, resolvedCandidate);
      if (relToResolvedRoot === "" || relToResolvedRoot.startsWith("..") || relToResolvedRoot.includes(`..${sep}`)) {
        return null;
      }

      const canonicalRoot = await realpath(resolvedRoot);
      const canonicalCandidate = await realpath(resolvedCandidate);

      const rel = relative(canonicalRoot, canonicalCandidate);
      if (rel === "" || rel.startsWith("..") || rel.includes(`..${sep}`)) {
        return null;
      }

      const stat = await lstat(canonicalCandidate);
      if (!stat.isFile()) return null;

      return canonicalCandidate;
    } catch {
      return null;
    }
  }
  private readonly logger = new Logger(SourceService.name);

  constructor(
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    private readonly access: ProjectAccessService,
    @Inject(YOUTUBE_STUDIO_PROVIDER) private readonly youtube: YoutubeStudioProvider,
    private readonly audit: AuditService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  async list(userId: string, projectId: string) {
    await this.access.requireView(projectId, userId);
    const sources = await this.sourceRepo.findByProjectId(projectId);
    return sources.map((s) => s.toRaw());
  }

  private async getVideoMetadata(userId: string, videoId: string) {
    try {
      // Prefer the user's OAuth token so private/unlisted creator-owned videos
      // can be added; public metadata remains available without a connection.
      return await this.youtube.getVideo(userId, videoId);
    } catch (error) {
      if (!(error instanceof UnauthorizedException) && !(error instanceof ForbiddenException)) throw error;
      try {
        return await this.youtube.getPublicVideo(videoId);
      } catch (publicLookupError) {
        // Preserve the actionable OAuth/scope error for private creator media.
        if (error instanceof ForbiddenException) throw error;
        throw publicLookupError;
      }
    }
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
    const metadata = await this.getVideoMetadata(userId, videoId);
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


  private async assertUploadFile(path: string, declaredSize: number, mimetype: string): Promise<void> {
    const info = await stat(path);
    if (!info.isFile() || info.size <= 0 || info.size !== declaredSize) {
      throw new BadRequestException("Uploaded video file is empty or its size could not be verified.");
    }
    if (info.size > 2 * 1024 * 1024 * 1024) {
      throw new BadRequestException("Video file exceeds the 2 GiB upload limit.");
    }
    const handle = await open(path, "r");
    const header = Buffer.alloc(16);
    let bytesRead = 0;
    try {
      ({ bytesRead } = await handle.read(header, 0, header.length, 0));
    } finally {
      await handle.close();
    }
    const isIsoBmff = bytesRead >= 12 && header.toString("ascii", 4, 8) === "ftyp";
    const isEbml = bytesRead >= 4 && header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    const signatureMatches = mimetype === "video/webm" || mimetype === "video/x-matroska" ? isEbml : isIsoBmff;
    if (!signatureMatches) {
      throw new BadRequestException("Video content does not match the declared media format.");
    }
  }
  /**
   * Persist a user-supplied, rights-authorized source file. YouTube's Data API
   * exposes metadata, not downloadable media streams; this is the supported
   * media hand-off for creator-owned and third-party sources.
   */
  async uploadAuthorizedMedia(
    userId: string,
    projectId: string,
    sourceId: string,
    file: { path: string; size: number; mimetype: string; originalname: string },
  ) {
    if (!file?.path) throw new BadRequestException("A non-empty video file is required.");

    // Multer has already written the temporary file. Always remove it, even
    // when authorization, validation, or persistence fails.
    try {
      const safeTempPath = await this.resolveSafeUploadTempPath(file.path);
      if (!safeTempPath) throw new BadRequestException("Upload temporary file is outside the permitted staging directory.");
      await this.access.requireEdit(projectId, userId);
      const source = await this.sourceRepo.findById(sourceId);
      if (!source || source.projectId !== projectId) throw new NotFoundException("Source not found");
      if (!source.rightsConfirmed) {
        throw new BadRequestException("Confirm that you have the rights to process this video before uploading its media.");
      }
      if (!Number.isFinite(file.size) || file.size <= 0) {
        throw new BadRequestException("A non-empty video file is required.");
      }

      // Validate the declared media type, but never use client-supplied
      // filename or MIME data in a filesystem/object-storage path.
      const supportedMimeTypes = new Set([
        "video/mp4",
        "video/quicktime",
        "video/x-m4v",
        "video/webm",
        "video/x-matroska",
      ]);
      if (!supportedMimeTypes.has(file.mimetype)) {
        throw new BadRequestException("Unsupported video format. Upload MP4, MOV, M4V, WebM, or MKV media.");
      }
      await this.assertUploadFile(safeTempPath, file.size, file.mimetype);

      const storageKey = `sources/${source.projectId}/${source.id}/original-${randomUUID()}`;
      let uploadAttempted = false;
      try {
        uploadAttempted = true;
        await this.storage.uploadFromFile(safeTempPath, storageKey, file.mimetype);

        let updated: Awaited<ReturnType<ProjectSourceRepository["update"]>>;
        try {
          updated = await this.sourceRepo.update(sourceId, {
            mediaStatus: "available",
            storageKey,
            errorMessage: null,
          });
        } catch (updateError) {
          // The database may have committed even when the client lost its
          // response. Read the pointer before deciding whether cleanup is safe.
          let persisted: Awaited<ReturnType<ProjectSourceRepository["findById"]>>;
          try {
            persisted = await this.sourceRepo.findById(sourceId);
          } catch {
            this.logger.error(`Could not verify source upload commit for ${source.id}; preserving uploaded object ${storageKey}`);
            throw updateError;
          }
          if (persisted?.storageKey === storageKey && persisted.mediaStatus === "available") {
            updated = persisted;
            this.logger.warn(`Recovered ambiguous source upload commit for ${source.id}`);
          } else {
            await this.storage.delete(storageKey).catch((cleanupError: unknown) => {
              this.logger.warn(`Unreferenced source upload cleanup failed for ${source.id}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`);
            });
            throw updateError;
          }
        }

        if (source.storageKey && source.storageKey !== storageKey) {
          await this.storage.delete(source.storageKey).catch((error: unknown) => {
            this.logger.warn(`Previous source media cleanup failed for ${source.id}: ${error instanceof Error ? error.message : String(error)}`);
          });
        }
        return updated.toRaw();
      } catch (error) {
        let databaseStateVerified = false;
        let databaseReferencesUpload = false;
        if (uploadAttempted) {
          // Even an upload call that rejects may have committed remotely.
          // Never delete the key unless a successful DB read proves it unused.
          try {
            const persisted = await this.sourceRepo.findById(sourceId);
            databaseStateVerified = true;
            databaseReferencesUpload = persisted?.storageKey === storageKey;
            if (!databaseReferencesUpload) {
              await this.storage.delete(storageKey).catch(() => undefined);
            }
          } catch {
            this.logger.error(`Could not verify source upload reference for ${source.id}; preserving ${storageKey}`);
          }
        }
        if (databaseStateVerified && !databaseReferencesUpload && (source.mediaStatus !== "available" || !source.storageKey)) {
          await this.sourceRepo.update(sourceId, {
            mediaStatus: "error",
            errorMessage: "The uploaded video could not be persisted. Please retry.",
          }).catch(() => undefined);
        }
        if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
        throw new BadRequestException("The uploaded video could not be saved to storage. Please retry.");
      }
    } finally {
      const safeTempPath = await this.resolveSafeUploadTempPath(file.path);
      if (safeTempPath) {
        await unlink(safeTempPath).catch(() => undefined);
      } else {
        this.logger.warn(`Skipped unlink for unexpected upload temp path: ${file.path}`);
      }
    }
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
