import { Injectable, Inject, Logger, BadRequestException } from "@nestjs/common";
import { PromptTranslationService } from "../../infrastructure/external/prompt-translation.service";
import { FilterGraphBuilder } from "../../infrastructure/external/filter-graph-builder";
import { JOB_REPOSITORY, JobRepository } from "../../domain/repositories/job.repository";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { STORAGE_SERVICE, StorageService } from "../../infrastructure/storage/storage.interface";
import {
  type StudioAction,
  type PlatformId,
  type StudioEditContext,
} from "@spikeclip/shared";
import { randomUUID } from "crypto";


const PLATFORM_DEFAULTS: Record<string, { aspectRatio: string; maxDuration: number }> = {
  "youtube-shorts": { aspectRatio: "9:16", maxDuration: 60 },
  "instagram-reels": { aspectRatio: "9:16", maxDuration: 90 },
  "tiktok": { aspectRatio: "9:16", maxDuration: 180 },
};

interface TranslatePromptDto {
  prompt: string;
  sceneStart: number;
  sceneEnd: number;
  platform: string;
  currentActions?: Array<Record<string, unknown>>;
  captions?: Array<{ text: string; start?: number; end?: number }>;
  music?: { name: string; volume: number } | null;
  template?: { id: string; name: string } | null;
  availableTemplates?: Array<{ id: string; name: string }>;
  history?: Array<{ role: string; content: string }>;
}

interface GeneratePreviewDto {
  sceneId: string;
  actions: Array<Record<string, unknown>>;
  platform: string;
}

@Injectable()
export class StudioService {
  private readonly logger = new Logger(StudioService.name);

  constructor(
    private readonly promptTranslation: PromptTranslationService,
    private readonly filterGraphBuilder: FilterGraphBuilder,
    @Inject(JOB_REPOSITORY) private readonly jobRepo: JobRepository,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly prisma: PrismaService
  ) {}

  async translatePrompt(userId: string, dto: TranslatePromptDto) {
    const platformId = dto.platform as PlatformId;
    const defaults = PLATFORM_DEFAULTS[dto.platform] ?? { aspectRatio: "9:16", maxDuration: 60 };

    try {
      const context: StudioEditContext = {
        platform: platformId,
        aspectRatio: defaults.aspectRatio,
        maxDuration: defaults.maxDuration,
        sceneStart: dto.sceneStart,
        sceneEnd: dto.sceneEnd,
        sceneDuration: dto.sceneEnd - dto.sceneStart,
        availableAssets: [],
        currentActions: (dto.currentActions ?? []) as StudioAction[],
        captions: dto.captions ?? [],
        music: dto.music ?? null,
        template: dto.template ?? null,
        availableTemplates: dto.availableTemplates ?? [],
      };

      const history = (dto.history ?? []).map((h) => ({
        role: (h.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
        content: h.content,
      }));

      const result = await this.promptTranslation.translate(dto.prompt, context, history);

      if (!result.success) {
        return {
          actions: [],
          ffmpegCommand: "",
          summary: undefined,
          clarification: result.clarification ?? {
            question: result.error ?? "Could not process your request",
            suggestions: ["Try rephrasing", "Be more specific"],
          },
        };
      }

      if (result.clarification) {
        return {
          actions: [],
          ffmpegCommand: "",
          summary: undefined,
          clarification: result.clarification,
        };
      }

      const actions = result.actions ?? [];

      const { command: ffmpegCommand } = this.filterGraphBuilder.buildCommand({
        actions,
        platform: platformId,
        quality: "1080p",
        format: "mp4",
        inputPath: "",
        outputPath: "",
      });

      return {
        actions,
        ffmpegCommand,
        summary: result.summary,
        clarification: null,
      };
    } catch (error) {
      this.logger.error(`Translation failed: ${error instanceof Error ? error.message : error}`);
      return {
        actions: [],
        ffmpegCommand: "",
        summary: undefined,
        clarification: {
          question: "Could you process your request. Please try again.",
          suggestions: ["Try rephrasing", "Be more specific"],
        },
      };
    }
  }

  async generatePreview(userId: string, dto: GeneratePreviewDto) {
    const lastSep = dto.sceneId.lastIndexOf("::");
    if (lastSep === -1) throw new BadRequestException("Invalid sceneId format. Expected 'jobId::sceneIndex'");
    const jobId = dto.sceneId.slice(0, lastSep);
    const sceneIndex = Number(dto.sceneId.slice(lastSep + 2));
    if (!Number.isInteger(sceneIndex) || sceneIndex < 0) throw new BadRequestException("Invalid scene index");
    const job = await this.jobRepo.findById(jobId);
    if (!job || job.userId !== userId) throw new BadRequestException("Job not found or unauthorized");
    if (!job.scenes?.[sceneIndex]) throw new BadRequestException("Scene not found");

    throw new BadRequestException(
      "Legacy URL-based previews are disabled. Add the video to a project, confirm processing rights, and upload the original media to preview edits.",
    );
  }

  async generatePreviewForScene(userId: string, jobId: string, sceneIndex: number, dto: Omit<GeneratePreviewDto, "sceneId">) {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new BadRequestException("Job not found");
    }

    if (job.userId !== userId) {
      throw new BadRequestException("Unauthorized");
    }

    const scenes = job.scenes ?? [];
    const scene = scenes[sceneIndex];
    if (!scene) {
      throw new BadRequestException("Scene not found");
    }

    const sceneId = `${jobId}::${sceneIndex}`;
    return this.generatePreview(userId, { ...dto, sceneId });
  }

  private getCacheKey(sceneId: string, actions: StudioAction[], platform: string): string {
    const hash = createHash("sha256")
      .update(JSON.stringify({ sceneId, actions, platform }))
      .digest("hex")
      .slice(0, 16);
    return `preview:${hash}`;
  }

  async saveActions(userId: string, jobId: string, studioEdits: Record<number, StudioAction[]> | null) {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new BadRequestException("Job not found");
    }
    if (job.userId !== userId) {
      throw new BadRequestException("Unauthorized");
    }

    return this.jobRepo.update(jobId, { studioEdits });
  }

  async getProject(userId: string, jobId: string): Promise<Record<string, unknown> | null> {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new BadRequestException("Job not found");
    }
    if (job.userId !== userId) {
      throw new BadRequestException("Unauthorized");
    }
    return job.project ?? null;
  }

  async saveProject(
    userId: string,
    jobId: string,
    project: Record<string, unknown> | null
  ): Promise<void> {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new BadRequestException("Job not found");
    }
    if (job.userId !== userId) {
      throw new BadRequestException("Unauthorized");
    }
    await this.jobRepo.update(jobId, { project });
  }

  /**
   * Download the requested source section once, cache it in storage, and return
   * a signed URL the OpenReel editor can import directly.
   * First checks if the shared source from SourceWorker covers the range,
   * and uses ffmpeg offset trimming instead of re-downloading.
   */
  async prepareSource(
    userId: string,
    jobId: string,
    _start: number,
    _end: number,
    _force = false,
  ): Promise<{ url: string; key: string }> {
    const job = await this.jobRepo.findById(jobId);
    if (!job || job.userId !== userId) {
      throw new BadRequestException("Job not found or unauthorized");
    }
    throw new BadRequestException(
      "Legacy URL-based source preparation is disabled. Use a project source with confirmed rights and an uploaded original video.",
    );
  }

  /**
   * Store an exported clip produced by the OpenReel editor and register a Clip
   * record. The file bytes are uploaded to storage under a generated key.
   */
  async saveExportedClip(
    userId: string,
    jobId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string },
    meta: {
      sceneIndex?: number;
      startTime?: number;
      endTime?: number;
      duration?: number;
      fileSize?: number;
      peakIntensity?: number;
    }
  ): Promise<{ id: string; fileUrl: string }> {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new BadRequestException("Job not found");
    }
    if (job.userId !== userId) {
      throw new BadRequestException("Unauthorized");
    }

    const contentTypes = new Set(["video/mp4", "video/webm"]);
    if (!contentTypes.has(file.mimetype)) throw new BadRequestException("Only MP4 or WebM editor exports are supported.");
    const contentType = file.mimetype;
    const storageKey = `clips/${jobId}/${randomUUID()}`;

    await this.storage.upload(file.buffer, storageKey, contentType);

    const created = await this.prisma.clip.create({
      data: {
        jobId,
        sceneIndex: meta.sceneIndex ?? 0,
        startTime: meta.startTime ?? 0,
        endTime: meta.endTime ?? meta.duration ?? 0,
        peakIntensity: meta.peakIntensity,
        status: "completed",
        fileUrl: storageKey,
        fileSize: file.buffer.length,
        duration: meta.duration,
        completedAt: new Date(),
      },
    });

    return { id: created.id, fileUrl: storageKey };
  }
}
