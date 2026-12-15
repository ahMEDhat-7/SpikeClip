import { Injectable, Inject, Logger, NotFoundException } from "@nestjs/common";
import { PROJECT_REPOSITORY, type ProjectRepository } from "../../domain/repositories/project.repository";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { GENERATED_CLIP_REPOSITORY, type GeneratedClipRepository } from "../../domain/repositories/generated-clip.repository";
import { YOUTUBE_CONNECTION_REPOSITORY, type YoutubeConnectionRepository } from "../../domain/repositories/youtube-connection.repository";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { AuditService } from "../../application/services/audit.service";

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
    data: { name: string; description?: string; youtubeConnectionId?: string; organizationId?: string },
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
    const project = await this.projectRepo.create({ userId, ...data });
    return project.toRaw();
  }

  async update(userId: string, projectId: string, data: { name?: string; description?: string }) {
    await this.access.requireEdit(projectId, userId);
    const updated = await this.projectRepo.update(projectId, data);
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
