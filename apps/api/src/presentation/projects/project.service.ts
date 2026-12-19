import { BadRequestException, Injectable, Inject, Logger, NotFoundException } from "@nestjs/common";
import { coerceProjectSettings } from "@spikeclip/shared";
import { PROJECT_REPOSITORY, type ProjectRepository } from "../../domain/repositories/project.repository";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { GENERATED_CLIP_REPOSITORY, type GeneratedClipRepository } from "../../domain/repositories/generated-clip.repository";
import { YOUTUBE_CONNECTION_REPOSITORY, type YoutubeConnectionRepository } from "../../domain/repositories/youtube-connection.repository";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { AuditService } from "../../application/services/audit.service";

/** S-B (B2): settings must be a plain object — arrays/strings are rejected. */
function isSettingsObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const INVALID_SETTINGS =
  "Invalid project settings: clipCount must be 1-20, minQuality must be 0-1, and every enum must be a known value.";

@Injectable()
export class ProjectService {
  private readonly logger = new Logger(ProjectService.name);

  constructor(
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(PROJECT_SCENE_REPOSITORY) private readonly sceneRepo: ProjectSceneRepository,
    @Inject(GENERATED_CLIP_REPOSITORY) private readonly clipRepo: GeneratedClipRepository,
    @Inject(YOUTUBE_CONNECTION_REPOSITORY) private readonly connectionRepo: YoutubeConnectionRepository,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /** Personal projects plus every project owned by an organization I belong to. */
  async list(userId: string) {
    const [personal, organizationIds] = await Promise.all([
      this.projectRepo.findByUserId(userId),
      this.access.organizationIdsForUser(userId),
    ]);
    const organizationProjects = await this.projectRepo.findByOrganizationIds(organizationIds);
    return [...personal, ...organizationProjects]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((p) => p.toRaw());
  }

  async get(userId: string, projectId: string) {
    const grant = await this.access.requireView(projectId, userId);
    return grant.project.toRaw();
  }

  async create(
    userId: string,
    data: {
      name: string;
      description?: string;
      youtubeConnectionId?: string;
      organizationId?: string;
      /** Partial PRD §10 settings (B2) — validated, defaults fill the gaps. */
      settings?: unknown;
    },
  ) {
    if (data.youtubeConnectionId) {
      const connection = await this.connectionRepo.findById(data.youtubeConnectionId);
      if (!connection || connection.userId !== userId) {
        throw new NotFoundException("YouTube connection not found");
      }
    }
    if (data.organizationId !== undefined) {
      // 404 for non-members (an org ID must not be probeable), 403 for a
      // member whose role cannot create projects (viewer).
      await this.access.requireOrganizationCapability(data.organizationId, userId, "createProjects");
    }
    let settingsJson: unknown = undefined;
    if (data.settings !== undefined) {
      if (!isSettingsObject(data.settings)) throw new BadRequestException(INVALID_SETTINGS);
      const validated = coerceProjectSettings(data.settings);
      if (validated === null) throw new BadRequestException(INVALID_SETTINGS);
      settingsJson = validated;
    }
    const project = await this.projectRepo.create({ userId, ...data, settingsJson });
    return project.toRaw();
  }

  async update(
    userId: string,
    projectId: string,
    data: { name?: string; description?: string; settings?: unknown },
  ) {
    const grant = await this.access.requireEdit(projectId, userId);
    if (data.settings === undefined) {
      const updated = await this.projectRepo.update(projectId, {
        name: data.name,
        description: data.description,
      });
      return updated.toRaw();
    }
    // Settings PATCH is a merge over the CURRENT snapshot (never a reset to
    // defaults), then re-validated as a whole — one zod parse guards both the
    // incoming patch and the result (B2).
    if (!isSettingsObject(data.settings)) throw new BadRequestException(INVALID_SETTINGS);
    const current = grant.project.settings;
    const merged = {
      ...(isSettingsObject(current) ? current : {}),
      ...data.settings,
    };
    const validated = coerceProjectSettings(merged);
    if (validated === null) throw new BadRequestException(INVALID_SETTINGS);
    const updated = await this.projectRepo.update(projectId, {
      name: data.name,
      description: data.description,
      settingsJson: validated,
    });
    return updated.toRaw();
  }

  async remove(userId: string, projectId: string) {
    const grant = await this.access.requireEdit(projectId, userId);
    await this.projectRepo.delete(projectId);
    await this.audit.record({
      actorUserId: userId,
      organizationId: grant.project.organizationId,
      projectId,
      action: "project.deleted",
      targetType: "project",
      targetId: projectId,
      metadata: { name: grant.project.name },
    });
  }

  async getWithDetails(userId: string, projectId: string) {
    const project = await this.get(userId, projectId);
    const sources = (await this.sourceRepo.findByProjectId(projectId)).map((s) => s.toRaw());
    const scenes = (await this.sceneRepo.findByProjectId(projectId)).map((s) => s.toRaw());
    const clips = (await this.clipRepo.findByProjectId(projectId)).map((c) => c.toRaw());
    return { project, sources, scenes, clips };
  }
}
