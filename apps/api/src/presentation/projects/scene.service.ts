import { Injectable, Inject, Logger, NotFoundException, BadRequestException } from "@nestjs/common";
import { PROJECT_SCENE_REPOSITORY, type ProjectSceneRepository } from "../../domain/repositories/project-scene.repository";
import { PROJECT_SOURCE_REPOSITORY, type ProjectSourceRepository } from "../../domain/repositories/project-source.repository";
import { QUEUE_SERVICE, type QueueService } from "../../domain/services/queue";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { BudgetService } from "../../application/services/budget.service";

@Injectable()
export class SceneService {
  private readonly logger = new Logger(SceneService.name);

  constructor(
    @Inject(PROJECT_SCENE_REPOSITORY) private readonly sceneRepo: ProjectSceneRepository,
    @Inject(PROJECT_SOURCE_REPOSITORY) private readonly sourceRepo: ProjectSourceRepository,
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
    private readonly access: ProjectAccessService,
    private readonly budget: BudgetService,
  ) {}

  async list(userId: string, projectId: string) {
    await this.access.requireView(projectId, userId);
    const scenes = await this.sceneRepo.findByProjectId(projectId);
    return scenes.map((s) => s.toRaw());
  }

  async listBySource(userId: string, projectId: string, sourceId: string) {
    await this.access.requireView(projectId, userId);
    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) {
      throw new NotFoundException("Source not found");
    }
    const scenes = await this.sceneRepo.findBySourceId(sourceId);
    return scenes.filter((scene) => scene.projectId === projectId).map((s) => s.toRaw());
  }

  async generateScenes(userId: string, projectId: string, sourceId: string) {
    await this.access.requireEdit(projectId, userId);

    const source = await this.sourceRepo.findById(sourceId);
    if (!source || source.projectId !== projectId) {
      throw new NotFoundException("Source not found");
    }

    if (source.sourceStatus === "analyzing") {
      return { status: "already_running" as const, message: "Scene generation already in progress" };
    }

    await this.budget.assertWithinBudget();

    const bullJobId = await this.queueService.addSceneGenerationJob({
      sourceId,
      projectId,
      userId,
    });

    this.logger.log(`Enqueued scene generation for source ${sourceId} (job ${bullJobId})`);
    return { status: "pending" as const, bullJobId, sourceId };
  }

  async update(userId: string, projectId: string, sceneId: string, data: { startTime?: number; endTime?: number; status?: string }) {
    await this.access.requireEdit(projectId, userId);
    const scene = await this.sceneRepo.findById(sceneId);
    if (!scene || scene.projectId !== projectId) {
      throw new NotFoundException("Scene not found");
    }
    const updateData: { startTime?: number; endTime?: number; status?: string; duration?: number } = { ...data };
    if (data.startTime !== undefined || data.endTime !== undefined) {
      const startTime = data.startTime ?? scene.startTime;
      const endTime = data.endTime ?? scene.endTime;
      if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0 || endTime <= startTime) {
        throw new BadRequestException("Invalid scene time range");
      }
      if (scene.sourceId) {
        const source = await this.sourceRepo.findById(scene.sourceId);
        if (
          source?.projectId === projectId &&
          source.duration !== null &&
          source.duration > 0 &&
          endTime > source.duration
        ) {
          throw new BadRequestException("Scene end time exceeds the source duration");
        }
      }
      updateData.duration = endTime - startTime;
    }
    const updated = await this.sceneRepo.update(sceneId, updateData);
    return updated.toRaw();
  }

  async remove(userId: string, projectId: string, sceneId: string) {
    await this.access.requireEdit(projectId, userId);
    const scene = await this.sceneRepo.findById(sceneId);
    if (!scene || scene.projectId !== projectId) {
      throw new NotFoundException("Scene not found");
    }
    return this.sceneRepo.delete(sceneId);
  }
}
