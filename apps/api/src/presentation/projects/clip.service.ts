import { Injectable, Inject, Logger, NotFoundException, BadRequestException, ForbiddenException } from "@nestjs/common";
import { readFile, unlink, mkdtemp, rm } from "fs/promises";
import { createWriteStream } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import { pipeline } from "stream/promises";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import { GENERATED_CLIP_REPOSITORY, type GeneratedClipRepository } from "../../domain/repositories/generated-clip.repository";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { USER_REPOSITORY, type UserRepository } from "../../domain/repositories/user.repository";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { STORAGE_SERVICE, type StorageService } from "../../infrastructure/storage/storage.interface";
import { MimeTypes } from "@spikeclip/shared";

const execFileAsync = promisify(execFile);

interface MulterFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Injectable()
export class ClipService {
  private readonly logger = new Logger(ClipService.name);

  constructor(
    @Inject(GENERATED_CLIP_REPOSITORY) private readonly clipRepo: GeneratedClipRepository,
    @Inject(PROJECT_SCENE_REPOSITORY) private readonly sceneRepo: ProjectSceneRepository,
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(USER_REPOSITORY) private readonly userRepo: UserRepository,
    private readonly access: ProjectAccessService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  async list(userId: string, projectId: string) {
    await this.access.requireView(projectId, userId);
    const clips = await this.clipRepo.findByProjectId(projectId);
    return clips.map((c) => c.toRaw());
  }

  async listByScene(userId: string, projectId: string, sceneId: string) {
    await this.access.requireView(projectId, userId);
    const scene = await this.sceneRepo.findById(sceneId);
    if (!scene || scene.projectId !== projectId) throw new NotFoundException("Scene not found");
    const clips = await this.clipRepo.findBySceneId(sceneId);
    return clips.filter((clip) => clip.projectId === projectId).map((c) => c.toRaw());
  }

  async get(userId: string, projectId: string, clipId: string) {
    await this.access.requireView(projectId, userId);
    const clip = await this.clipRepo.findById(clipId);
    if (!clip || clip.projectId !== projectId) throw new NotFoundException("Clip not found");
    return clip.toRaw();
  }

  async remove(userId: string, projectId: string, clipId: string) {
    await this.access.requireEdit(projectId, userId);
    const clip = await this.clipRepo.findById(clipId);
    if (!clip || clip.projectId !== projectId) throw new NotFoundException("Clip not found");
    return this.clipRepo.delete(clipId);
  }

  async getSignedDownloadUrl(fileUrl: string): Promise<string> {
    return this.storage.getSignedUrl(fileUrl);
  }

  async prepareEditorSource(
    userId: string,
    projectId: string,
    body: { sourceId: string; startTime: number; endTime: number },
  ): Promise<{ url: string }> {
    await this.access.requireEdit(projectId, userId);
    const source = await this.sourceRepo.findById(body.sourceId);
    if (!source || source.projectId !== projectId) throw new NotFoundException("Source not found");

    if (!source.rightsConfirmed) {
      throw new ForbiddenException("Processing rights must be confirmed for this source before processing media");
    }
    if (source.mediaStatus !== "available" || !source.storageKey) {
      throw new BadRequestException("Upload the authorized original video before preparing an editor source.");
    }

    if (
      !Number.isFinite(body.startTime) ||
      !Number.isFinite(body.endTime) ||
      body.startTime < 0 ||
      body.endTime <= body.startTime ||
      (source.duration !== null && source.duration > 0 && body.endTime > source.duration)
    ) {
      throw new BadRequestException("Invalid time range");
    }

    let tmpDir: string | null = null;
    let tmpFile: string | null = null;
    try {
      tmpDir = await mkdtemp(join(tmpdir(), "editor-src-"));
      const originalPath = join(tmpDir, "authorized-original.mp4");
      tmpFile = join(tmpDir, "section.mp4");
      const mediaStream = await this.storage.createReadStream(source.storageKey);
      await pipeline(mediaStream, createWriteStream(originalPath));
      await execFileAsync("ffmpeg", [
        "-y", "-ss", String(body.startTime), "-i", originalPath,
        "-t", String(body.endTime - body.startTime),
        "-c:v", "libx264", "-c:a", "aac", tmpFile,
      ]);
      await unlink(originalPath).catch(() => undefined);
      const fileBuffer = await readFile(tmpFile);
      const storageKey = `editor-sources/${projectId}/${body.sourceId}-${body.startTime}-${body.endTime}.mp4`;
      await this.storage.upload(fileBuffer, storageKey, MimeTypes.VIDEO_MP4);
      return { url: await this.storage.getSignedUrl(storageKey, 3600) };
    } finally {
      if (tmpFile) await unlink(tmpFile).catch(() => {});
      if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async exportEditorClip(
    userId: string,
    projectId: string,
    file: MulterFile,
    body: { sceneId?: string; sourceId?: string; startTime?: string; endTime?: string; platform?: string; duration?: string; peakIntensity?: string },
  ): Promise<{ clipId: string; status: string }> {
    await this.access.requireEdit(projectId, userId);
    if (!file) throw new BadRequestException("No file provided");

    if (!body.sceneId || !body.sourceId) {
      throw new BadRequestException("sceneId and sourceId are required to save an editor export");
    }
    if (file.size <= 0 || file.mimetype !== MimeTypes.VIDEO_MP4) {
      throw new BadRequestException("A non-empty MP4 video file is required");
    }

    const scene = await this.sceneRepo.findById(body.sceneId);
    if (!scene || scene.projectId !== projectId || scene.sourceId !== body.sourceId) {
      throw new NotFoundException("Scene not found");
    }
    const source = await this.sourceRepo.findById(body.sourceId);
    if (!source || source.projectId !== projectId) {
      throw new NotFoundException("Source not found");
    }
    if (!source.rightsConfirmed) {
      throw new ForbiddenException("Processing rights must be confirmed for this source before exporting");
    }

    const duration = body.duration === undefined ? scene.duration : Number(body.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new BadRequestException("A valid positive clip duration is required");
    }

    const storageKey = `clips/${projectId}/${randomUUID()}.mp4`;
    let uploadAttempted = false;
    let clipId: string | undefined;
    try {
      const clip = await this.clipRepo.create({
        projectId,
        sceneId: scene.id,
        sourceId: source.id,
        platform: body.platform,
        aspectRatio: "9:16",
        duration,
      });
      clipId = clip.id;
      // Mark before calling the provider: a failed/timeout upload may have
      // persisted an object even though the promise rejected.
      uploadAttempted = true;
      await this.storage.upload(file.buffer, storageKey, MimeTypes.VIDEO_MP4);
      await this.clipRepo.update(clip.id, {
        status: "completed",
        fileUrl: storageKey,
        size: file.size,
        completedAt: new Date(),
      });

      // The repository performs the quota increment with a conditional SQL
      // update, so concurrent exports cannot oversubscribe the plan.
      const reserved = await this.userRepo.incrementClips(userId, 1);
      if (!reserved) {
        throw new BadRequestException("Clip export limit reached on your current plan");
      }
      this.logger.log(`Editor clip saved: ${clip.id} for project ${projectId}`);
      return { clipId: clip.id, status: "completed" };
    } catch (error) {
      if (uploadAttempted) await this.storage.delete(storageKey).catch(() => undefined);
      if (clipId) await this.clipRepo.delete(clipId).catch(() => undefined);
      throw error;
    }
  }
}
